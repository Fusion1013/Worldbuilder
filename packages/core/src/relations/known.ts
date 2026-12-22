/**
 * Who knows of a relation, and changing it (RELATIONS.md §10.2): keep it from the players, make it
 * known, mark it as only the public version, or reveal it in a session. A relation written as a
 * plain property can't carry any of that, so it moves to a relationship note. Nothing is written
 * here: callers get mutations.
 */
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Mutation } from "../mutations.ts";
import type { Vault } from "../vault.ts";
import { isSecret } from "../world.ts";
import type { Relation } from "./graph.ts";
import { claimsOf, endId, heldBy } from "./perspective.ts";
import { noteFor, type RelationPlan } from "./relate.ts";

export type Known = "everyone" | "gm" | "claimed" | "believed";
export const KNOWN_WORDS: Record<Known, string> = {
  everyone: "True, and known", gm: "True, and secret", claimed: "Only what people believe", believed: "Only what some believe",
};

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);
const baseOf = (k: string) => (k.includes("@") ? k.slice(0, k.indexOf("@")) : k);
const linkOf = (vault: Vault, p: VaultPath) => `[[${vault.resolve(vault.get(p)!.title) === p ? vault.get(p)!.title : p.replace(/\.md$/i, "")}]]`;

export function knownOf(r: Relation): Known {
  return r.truth ? (r.public ? "everyone" : "gm") : r.public || r.claim ? "claimed" : "believed";
}

/** The session each of its notes is revealed in, if any. */
export function revealedIn(vault: Vault, r: Relation): VaultPath | undefined {
  for (const s of r.sources) {
    if (s.kind === "derived") continue;
    for (const v of asList(vault.get(s.path)?.data["revealed-in"])) {
      const id = endId(vault, v);
      if (id && vault.get(id)) return id;
    }
  }
  return undefined;
}

/** Why it is secret, in words, or undefined when it isn't. */
export function whySecret(vault: Vault, r: Relation): string | undefined {
  if (r.public || !r.truth) return undefined;
  if (r.derived) return "it follows from a secret relation";
  if (vault.relations.kinds.get(r.kind)?.secret) return `every "${r.labelFrom}" is secret`;
  for (const id of [r.from, r.to]) { const n = vault.get(id); if (n && vault.isSecret(n)) return `${n.title} is a secret note`; }
  for (const s of r.sources) {
    if (s.kind === "derived") continue;
    const n = vault.get(s.path)!;
    if (s.kind === "note") return isSecret(n, vault.config) ? `the note ${n.title} is secret` : heldBy(vault, n).public ? `the note ${n.title} is about something secret` : `the note ${n.title} says who knows`;
    const claim = claimsOf(vault, n).find((c) => c.truth === baseOf(s.key));
    if (claim) return `${n.title} has ${claim.field.name}, which is what people believe`;
    return `${baseOf(s.key)} is a secret property`;
  }
  return undefined;
}

export interface KnownChange {
  who: "everyone" | "gm" | "claimed";
  /** Players learn how things are in this session. */
  session?: VaultPath | null;
}

export function knownPlan(vault: Vault, r: Relation, to: KnownChange): RelationPlan {
  const fail = (error: string): RelationPlan => ({ mutations: [], summary: error, label: "", error });
  const ends = [r.from, r.to].map((id) => vault.get(id));
  const [a, b] = ends;
  if (r.derived) return fail("This one is derived: change the relations it follows from");
  if (!a || !b) return fail("One of them has no note yet: create it first");
  const words = `${a.title} ${r.labelFrom} ${b.title}`;
  const kind = vault.relations.kinds.get(r.kind);
  if (!kind) return fail(`Give ${r.kind} a kind of its own in relations.yaml first`);
  if (to.who !== "gm" && kind.secret) return fail(`Every "${kind.label}" is secret (relations.yaml)`);
  const hidden = ends.find((n) => n && vault.isSecret(n));
  if (hidden && to.who !== "gm") return fail(`${hidden.title} is a secret note: reveal that note first`);
  const now = knownOf(r);
  const session = to.session ? vault.get(to.session) : undefined;
  if (to.session && !session) return fail("No such session");
  if (to.who === "everyone" && session) return fail("Everyone knows it already: there is nothing to reveal");
  const ms: Mutation[] = [];
  const said: string[] = [];
  const setKey = (n: NoteRecord, key: string, value: unknown) => {
    if (value === undefined ? key in n.data : JSON.stringify(n.data[key]) !== JSON.stringify(value)) ms.push(value === undefined ? { kind: "deleteProperty", path: n.path, key } : { kind: "setProperty", path: n.path, key, value });
  };
  const reveal = session ? linkOf(vault, session.path) : undefined;

  // relationship notes say it themselves
  const notes = [...new Set(r.sources.flatMap((s) => (s.kind === "note" ? [s.path] : [])))].map((p) => vault.get(p)!);
  for (const n of notes) {
    if (to.who !== "gm" && isSecret(n, vault.config) && n.data.secret !== true) return fail(`${n.title} is in a secret folder: move the note first`);
    const beliefs = heldBy(vault, n).beliefs.map((p) => linkOf(vault, p));
    setKey(n, "secret", to.who === "gm" && !beliefs.length ? true : undefined);
    setKey(n, "perspective", to.who === "claimed" ? (beliefs.length ? ["public", ...beliefs] : "public") : beliefs.length ? ["truth", ...(to.who === "everyone" ? ["public"] : []), ...beliefs] : undefined);
    if (String(n.data.variant ?? "").toLowerCase() === "claimed" && to.who !== "claimed") setKey(n, "variant", undefined);
    if (to.session !== undefined || to.who === "everyone") setKey(n, "revealed-in", reveal);
    const all = vault.relationGraph(null, now === "everyone" || now === "gm" ? "truth" : "public").edges.filter((e) => e.sources.some((s) => s.kind === "note" && s.path === n.path)).length;
    said.push(`Changes the note ${n.title}${all > 1 ? `, and with it all ${all} relations it states` : ""}.`);
  }

  // properties
  const props = r.sources.flatMap((s) => (s.kind === "property" ? [s] : []));
  const same = now === to.who;
  for (const s of props) {
    const n = vault.get(s.path)!, base = baseOf(s.key), other = n.path === a.path ? b : a;
    const claims = claimsOf(vault, n), claim = claims.find((c) => c.truth === base || c.field.name === base);
    if (claim || same) {
      if (!same) return fail(`${n.title} has ${claim!.field.name}: change that property, or reveal it in a session`);
      // the whole note's secrets are revealed together
      if (to.session !== undefined && now !== "everyone" && !notes.length) {
        if (claim || session) { setKey(n, "revealed-in", reveal); said.push(session ? `Reveals every secret property of ${n.title} in ${session.title}.` : `${n.title}'s secret properties are secret again.`); }
      }
      continue;
    }
    if (s.key.includes("@") || Object.keys(n.data).some((k) => k.startsWith(base + "@"))) return fail(`${n.title}'s ${base} changes over time: write this one as a relationship note by hand`);
    const cur = n.data[base], left = asList(cur).filter((x) => endId(vault, x) !== other.path);
    setKey(n, base, Array.isArray(cur) && left.length ? left : undefined);
    said.push(`Takes ${other.title} out of ${base} in ${n.title}.`);
  }
  if (props.length && !same && !notes.length) {
    const extra: Record<string, unknown> = to.who === "gm" ? { secret: true } : to.who === "claimed" ? { perspective: "public" } : {};
    if (reveal) extra["revealed-in"] = reveal;
    const made = noteFor(vault, kind, a, b, extra);
    ms.push(made.mutation);
    said.push(`Creates the note ${made.path.replace(/\.md$/, "")}.`);
  }
  if (!ms.length) return fail("Nothing to change");
  const what = session ? `revealed in ${session.title}` : to.who === "everyone" ? "known to everyone" : to.who === "gm" ? "a secret" : "only what people believe";
  return { mutations: ms, label: `${words}: ${what}`, summary: said.join(" ") };
}
