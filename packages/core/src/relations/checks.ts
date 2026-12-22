/**
 * Consistency checks for relations (RELATIONS.md §10.8). Hints, not errors: a date written as a
 * year covers that whole year, and a problem is reported only when no day in it would do.
 */
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Mutation } from "../mutations.ts";
import type { Vault } from "../vault.ts";
import type { Relation, RelationNode } from "./graph.ts";
import { newNoteText } from "../mutations.ts";
import { heldBy } from "./perspective.ts";
import { knownPlan } from "./known.ts";

export type RelationProblemKind = "descent" | "age" | "union" | "cycle" | "dates" | "ends" | "house" | "missing" | "placeholder" | "leak" | "kind";

export interface RelationProblem {
  note: NoteRecord;
  kind: RelationProblemKind;
  text: string;
  related?: VaultPath;
  fix?: { label: string; mutations: Mutation[] };
}

const LINK = /\[\[([^\]|#^]+)/;
const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

export function relationProblems(vault: Vault): RelationProblem[] {
  const out: RelationProblem[] = [];
  const g = vault.relationGraph(null);
  const time = vault.time, limits = vault.relations.checks;
  const noteOf = (id: string) => vault.get(id);
  const fmt = (d: number) => vault.calendars.format(Math.floor(d), "year");
  const yearOf = (d: number) => vault.calendars.default.fromDay(Math.floor(d)).year;
  const life = (n: NoteRecord) => {
    const t = time.noteTime(n);
    return { bornFrom: t.start?.from, bornTo: t.start?.to, end: t.end?.to, endFrom: t.end?.from };
  };
  const owner = (e: Relation): NoteRecord | undefined => { const s = e.sources.find((x) => x.kind !== "derived") as { path: VaultPath } | undefined; return s && noteOf(s.path); };
  const descent = g.edges.filter((e) => g.kind(e.kind)?.layout === "descent" && !e.derived);

  // ---- parents and children: dates and ages
  for (const e of descent) {
    const parent = noteOf(e.from), child = noteOf(e.to);
    if (!parent || !child || e.variant === "adoptive" || e.variant === "foster") continue;
    const p = life(parent), c = life(child);
    if (c.bornFrom === undefined) continue;
    const mother = parent.data.sex === "female";
    if (p.bornFrom !== undefined && c.bornTo! < p.bornFrom) {
      out.push({ note: child, kind: "descent", related: parent.path, text: `was born in ${fmt(c.bornFrom)}, before their parent ${parent.title} (${fmt(p.bornFrom)})` });
      continue;
    }
    if (p.end !== undefined && yearOf(c.bornFrom) - yearOf(p.end) > (mother ? 0 : limits.posthumous))
      out.push({ note: child, kind: "descent", related: parent.path, text: `was born in ${fmt(c.bornFrom)}, after their parent ${parent.title} died (${fmt(p.end)})` });
    if (p.bornFrom === undefined) continue;
    const species = typeof parent.data.species === "string" ? limits.species.get(parent.data.species.replace(/^\[\[|\]\]$/g, "").toLowerCase()) : undefined;
    const [min, max] = (species ?? limits)[mother ? "motherAge" : "parentAge"];
    const oldest = yearOf(c.bornTo!) - yearOf(p.bornFrom), youngest = yearOf(c.bornFrom) - yearOf(p.bornTo!) - 1;
    if (oldest < min) out.push({ note: child, kind: "age", related: parent.path, text: `was born in ${fmt(c.bornFrom)}, when their parent ${parent.title} was ${oldest} at most` });
    else if (youngest >= max) out.push({ note: child, kind: "age", related: parent.path, text: `was born in ${fmt(c.bornFrom)}, when their parent ${parent.title} was over ${max}` });
  }

  // ---- someone who is their own ancestor: each loop once
  const parents = new Map<string, string[]>();
  for (const e of descent) (parents.get(e.to) ?? parents.set(e.to, []).get(e.to)!).push(e.from);
  const state = new Map<string, 1 | 2>();
  for (const start of parents.keys()) {
    if (state.has(start)) continue;
    const stack: { id: string; i: number }[] = [{ id: start, i: 0 }];
    state.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1], next = parents.get(top.id)?.[top.i++];
      if (next === undefined) { state.set(top.id, 2); stack.pop(); continue; }
      if (state.get(next) === 1) {
        const loop = stack.slice(stack.findIndex((x) => x.id === next)).map((x) => x.id);
        const n = loop.map(noteOf).find(Boolean);
        if (n) out.push({ note: n, kind: "cycle", text: `is their own ancestor: ${[...loop, loop[0]].map((x) => g.nodes.get(x)!.title).join(" ← ")}` });
      } else if (!state.has(next)) { state.set(next, 1); stack.push({ id: next, i: 0 }); }
    }
  }

  for (const e of g.edges) {
    const k = g.kind(e.kind);
    if (!k || k.auto || e.derived) continue;
    const a = noteOf(e.from), b = noteOf(e.to);
    // ---- unions outside a partner's life
    if (k.layout === "union" && a && b) {
      const [x, y] = (life(a).bornFrom ?? -Infinity) <= (life(b).bornFrom ?? -Infinity) ? [a, b] : [b, a];
      const lx = life(x), ly = life(y);
      if (lx.end !== undefined && ly.bornFrom !== undefined && ly.bornFrom > lx.end)
        out.push({ note: y, kind: "union", related: x.path, text: `is ${k.label} ${x.title}, who died in ${fmt(lx.end)}, before ${y.title} was born (${fmt(ly.bornFrom)})` });
      else if (e.since !== undefined) for (const [who, l] of [[a, life(a)], [b, life(b)]] as const) {
        const src = e.sources.find((s) => s.kind !== "derived") as { path: VaultPath };
        const at = noteOf(src.path) ?? a;
        if (l.bornFrom !== undefined && e.since < l.bornFrom && yearOf(e.since) < yearOf(l.bornFrom)) out.push({ note: at, kind: "union", related: who.path, text: `${a.title} ${k.label} ${b.title} from ${fmt(e.since)}, before ${who.title} was born (${fmt(l.bornFrom)})` });
        else if (l.end !== undefined && e.since > l.end) out.push({ note: at, kind: "union", related: who.path, text: `${a.title} ${k.label} ${b.title} from ${fmt(e.since)}, after ${who.title} died (${fmt(l.end)})` });
      }
    }
    // ---- the wrong kind of note at an end
    if (a && b) {
      const isA = (n: NoteRecord, t: string) => vault.schemas.isA(n.type, t);
      const wrong = (n: NoteRecord, want: string) => { if (!isA(n, want)) out.push({ note: owner(e) ?? n, kind: "ends", related: n.path, text: `${a.title} ${k.label} ${b.title}, but ${n.title} is a ${n.type}, not a ${want}` }); };
      if (k.layout === "descent" || k.layout === "union") { wrong(a, "character"); wrong(b, "character"); }
      else if (e.kind === "member") { wrong(a, "character"); wrong(b, "faction"); }
      else if (e.kind === "leads") wrong(a, "character");
    }
    // ---- written in two places with different dates
    if (e.sources.length > 1) {
      const starts = e.sources.flatMap((s) => {
        const n = s.kind === "derived" ? undefined : noteOf(s.path);
        if (!n) return [];
        const day = s.kind === "note" ? time.noteTime(n).start?.from : s.kind === "property" && s.key.includes("@") ? time.noteTime(n).changes.get(s.key.slice(0, s.key.indexOf("@")))?.find((d) => d.key === s.key)?.day : undefined;
        return [{ n, day }];
      });
      const first = new Map<VaultPath, { n: NoteRecord; day: number }>();   // a note's earliest date for it
      for (const s of starts) if (s.day !== undefined && !(first.get(s.n.path)?.day! <= s.day)) first.set(s.n.path, { n: s.n, day: s.day });
      const list = [...first.values()], other = list.find((s) => s.day !== list[0].day);
      const title = (id: string) => g.nodes.get(id)!.title;
      if (other) out.push({ note: list[0].n, kind: "dates", related: other.n.path, text: `${title(e.from)} ${k.label} ${title(e.to)} from ${fmt(list[0].day)} here, but from ${fmt(other.day)} in ${other.n.title}` });
    }
  }

  // ---- links to notes that don't exist, and unnamed people who have a note by now
  const names = new Map<string, NoteRecord>();
  for (const n of vault.notes.values()) for (const t of [n.title, ...n.aliases]) if (!names.has(norm(t))) names.set(norm(t), n);
  const reported = new Set<string>();
  for (const e of g.edges) {
    if (e.derived || g.kind(e.kind)?.auto) continue;
    for (const id of [e.from, e.to]) {
      const node = g.nodes.get(id)!;
      if (!node.missing && !node.placeholder) continue;
      const n = owner(e);
      if (!n || reported.has(id + "|" + n.path)) continue;
      if (node.missing) {
        reported.add(id + "|" + n.path);
        out.push({ note: n, kind: "missing", text: `links to [[${node.title}]], which doesn't exist`, fix: createFix(vault, n, node, e, g.kind(e.kind)?.layout) });
      } else {
        const hit = names.get(norm(node.title));
        if (!hit || hit.path === n.path) continue;
        reported.add(id + "|" + n.path);
        out.push({ note: n, kind: "placeholder", related: hit.path, text: `names "${node.title}" as plain text, and there is a note called that`, fix: linkFix(vault, n, node.title, hit) });
      }
    }
  }

  // ---- houses, by the world's own rule
  if (limits.house !== "none") {
    const sex = limits.house === "father" ? "male" : "female";
    const houses = (id: string) => g.of(id).filter((v) => v.rel.kind === "member" && v.outgoing).map((v) => v.other);
    for (const id of parents.keys()) {
      const child = noteOf(id), parent = parents.get(id)!.map(noteOf).find((n) => n?.data.sex === sex);
      if (!child || !parent) continue;
      const mine = houses(id), theirs = houses(parent.path);
      if (mine.length && theirs.length && !mine.some((h) => theirs.some((x) => x.id === h.id)))
        out.push({ note: child, kind: "house", related: parent.path, text: `belongs to ${mine.map((h) => h.title).join(", ")}, but their ${limits.house} ${parent.title} to ${theirs.map((h) => h.title).join(", ")}` });
    }
  }
  // ---- secrets given away: the public version next to an openly written truth
  const words = (e: Relation) => `${g.nodes.get(e.from)!.title} ${e.labelFrom} ${g.nodes.get(e.to)!.title}`;
  const sexOf = (id: string) => { const s = noteOf(id)?.data.sex; return typeof s === "string" ? s : ""; };
  for (const c of g.claims) {
    const at = owner(c);
    if (!at || !c.claim || !c.public) continue;
    let open: Relation[];
    if (g.kind(c.kind)?.layout === "descent") {
      const parents = g.edges.filter((e) => e.kind === c.kind && e.to === c.to && e.public);
      const same = parents.filter((e) => sexOf(c.from) && sexOf(e.from) === sexOf(c.from));
      open = same.length ? same : parents.length > 1 ? parents : [];
    } else open = g.edges.filter((e) => e.public && !e.derived && e.kind !== c.kind && (e.category === c.category || (e.valence ?? 0) * (c.valence ?? 0) < 0)
      && [e.from, e.to].sort().join() === [c.from, c.to].sort().join()
      && !(e.until !== undefined && c.since !== undefined && e.until < c.since) && !(c.until !== undefined && e.since !== undefined && c.until < e.since));
    for (const e of open) {
      const plan = knownPlan(vault, e, { who: "gm" });
      out.push({ note: at, kind: "leak", related: owner(e)?.path, text: `says people believe that ${words(c)}, but players also see the truth: ${words(e)}`, fix: plan.error ? undefined : { label: "Keep it secret", mutations: plan.mutations } });
    }
  }
  for (const e of g.edges) {
    if (!e.claim || !e.truth || !e.public) continue;
    const says = e.sources.flatMap((s) => (s.kind === "note" ? [noteOf(s.path)!] : [])).find((n) => { const h = heldBy(vault, n); return h.explicit && !h.truth; });
    const other = e.sources.flatMap((s) => (s.kind !== "derived" && s.path !== says?.path ? [s.path] : []))[0];
    if (says) out.push({ note: says, kind: "leak", related: other, text: `says ${words(e)} is only what people believe, but another note says it is so` });
  }
  for (const i of g.issues) { const n = i.path ? noteOf(i.path) : undefined; if (n) out.push({ note: n, kind: "kind", text: i.message }); }
  return out.sort((a, b) => a.note.title.localeCompare(b.note.title) || a.text.localeCompare(b.text));
}

/** Make the missing note, next to the one that links to it. */
function createFix(vault: Vault, n: NoteRecord, node: RelationNode, e: Relation, layout?: string): RelationProblem["fix"] {
  if (/[\\:*?"<>|]/.test(node.title)) return undefined;
  const src = e.sources.find((s) => s.kind === "property") as { key: string } | undefined;
  const type = (src && vault.schemas.field(n.type, src.key.split("@")[0])?.target?.[0]) ?? (layout === "descent" || layout === "union" ? "character" : e.kind === "member" ? (node.id === e.to ? "faction" : "character") : n.type);
  const path = node.title.includes("/") ? `${node.title}.md` : `${n.folder && !vault.schemas.isA(n.type, "relationship") ? n.folder + "/" : ""}${node.title}.md`;
  return { label: `Create ${node.title.split("/").pop()}`, mutations: [{ kind: "create", path, text: newNoteText({ type }) }] };
}

/** Turn a plain name into a link, wherever this note writes it. */
function linkFix(vault: Vault, n: NoteRecord, text: string, to: NoteRecord): RelationProblem["fix"] {
  const link = `[[${vault.resolve(to.title) === to.path ? to.title : to.path.replace(/\.md$/i, "")}]]`;
  const ms: Mutation[] = [];
  for (const [key, v] of Object.entries(n.data)) {
    const same = (x: unknown) => typeof x === "string" && !LINK.test(x) && norm(x) === norm(text);
    const field = vault.schemas.field(n.type, key.split("@")[0]);
    if (field?.type !== "link" && field?.type !== "links" && !["partners", "between", "members", "children", "from", "to"].includes(key)) continue;
    if (same(v)) ms.push({ kind: "setProperty", path: n.path, key, value: link });
    else if (Array.isArray(v) && v.some(same)) ms.push({ kind: "setProperty", path: n.path, key, value: v.map((x) => (same(x) ? link : x)) });
  }
  return ms.length ? { label: `Link to ${to.title}`, mutations: ms } : undefined;
}
