/**
 * The relation graph (RELATIONS.md §3–4): every typed relation in the vault as of one time,
 * read from link properties and relationship notes, with placeholders for people who have no
 * note yet, and derived relations (siblings) added on top. Views read this, never the notes.
 */
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Cursor } from "../time.ts";
import type { FieldDef } from "../schema.ts";
import type { Vault } from "../vault.ts";
import { autoKind, findKind, type RelationKind } from "./registry.ts";
import { planeLinks } from "../planes/planes.ts";
import type { PortalState } from "../planes/portals.ts";
import { claimsOf, heldBy, noteKind, PUBLIC, TRUTH, type Claim, type Perspective } from "./perspective.ts";

/** A node: a note, a placeholder ("Unnamed wife", written as plain text in a link list) or a link to a note that doesn't exist. */
export interface RelationNode {
  id: string;
  title: string;
  path?: VaultPath;
  placeholder?: boolean;
  /** A wikilink to a note that doesn't exist (yet). */
  missing?: boolean;
  /** The note a placeholder is written on. */
  owner?: VaultPath;
}

export type RelationSource =
  | { kind: "property"; path: VaultPath; key: string }
  | { kind: "note"; path: VaultPath }
  | { kind: "derived"; rule: string; via: string[] };

export interface Relation {
  /** Stable for the same relation: kind and ends. */
  id: string;
  kind: string;
  from: string;
  to: string;
  symmetric: boolean;
  category: string;
  /** Read from the `from` end: "Aldwin is *parent of* Isra". */
  labelFrom: string;
  /** Read from the `to` end: "Isra is *child of* Aldwin". */
  labelTo: string;
  /** The `to` end's label is the same words as `from`'s, read backwards ("← ruled by"). */
  backwards: boolean;
  valence?: number;
  /** How each end feels about the other, when a relationship note says so (`valence-a`, `valence-b`). */
  feelings?: { from?: number; to?: number };
  reasons: string[];
  variant?: string;
  /** Birth order of the child, for `descent` kinds. */
  order?: number;
  /** GM-only: the public neither knows nor believes it. */
  secret: boolean;
  /** It is so. A claim or a belief that isn't true has false here (RELATIONS.md §10.2). */
  truth: boolean;
  /** What everyone knows or believes. */
  public: boolean;
  /** Written as the public version of something (`perspective: public`, `claimed-parents`). */
  claim: boolean;
  /** Notes (factions, people) who hold it to be so, besides the public. */
  beliefs: VaultPath[];
  derived: boolean;
  /** When the value in force took effect (a dated key, or a relationship note's start). */
  since?: number;
  until?: number;
  sources: RelationSource[];
  /** Two planes joined by portals: which, how they are at the date, and the best of them. */
  portals?: { path: VaultPath; state: PortalState }[];
  state?: PortalState;
}

/** One relation seen from one of its nodes. */
export interface RelationView {
  rel: Relation;
  other: RelationNode;
  /** The words from this node's side: "child of", "married to". */
  label: string;
  backwards: boolean;
  /** This node is the relation's `from` end. */
  outgoing: boolean;
}

export interface RelationIssue { path?: VaultPath; message: string }

export class RelationGraph {
  readonly nodes = new Map<string, RelationNode>();
  readonly edges: Relation[] = [];
  /** In the true graph: what is claimed or believed and isn't so. Not among `edges`: nothing reckons with them. */
  readonly claims: Relation[] = [];
  readonly issues: RelationIssue[] = [];
  private byNode = new Map<string, Relation[]>();
  private kinds: Map<string, RelationKind>;
  readonly at: Cursor;

  /** Whose version this is: `truth`, `public`, or a note's path. */
  readonly perspective: Perspective;

  constructor(at: Cursor, kinds: Map<string, RelationKind>, perspective: Perspective = TRUTH) { this.at = at; this.kinds = kinds; this.perspective = perspective; }

  /** The kind of a relation (registry kinds and the auto kinds made for this graph). */
  kind(id: string): RelationKind | undefined { return this.kinds.get(id); }

  /** @internal */
  index() {
    this.byNode.clear();
    for (const e of this.edges) for (const id of e.from === e.to ? [e.from] : [e.from, e.to]) {
      if (!this.byNode.has(id)) this.byNode.set(id, []);
      this.byNode.get(id)!.push(e);
    }
  }

  /** The relations of a node (a note path, or a placeholder id), each read from that node's side. */
  of(id: string): RelationView[] {
    return (this.byNode.get(id) ?? []).map((rel) => {
      const outgoing = rel.from === id;
      const other = this.nodes.get(outgoing ? rel.to : rel.from)!;
      return { rel, other, outgoing, label: outgoing ? rel.labelFrom : rel.labelTo, backwards: !outgoing && rel.backwards };
    });
  }

  /** Nodes linked to this one by relations of these kinds (all kinds if none given). */
  neighbors(id: string, kinds?: string[]): RelationNode[] {
    return this.of(id).filter((v) => !kinds || kinds.includes(v.rel.kind)).map((v) => v.other);
  }
}

const WIKILINK = /\[\[([^\]|#^\n]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/;
/** Keys that hold links but aren't relations between notes. */
const NOT_RELATIONS = new Set(["revealed-in", "sketches", "shape", "scenario", "image", "template", "battle-map"]);
/** Keys a relationship note lists its members in. */
const MEMBER_KEYS = ["partners", "between", "members"];

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);
const strList = (v: unknown) => asList(v).filter((x) => typeof x === "string" || typeof x === "number").map((x) => String(x).trim()).filter(Boolean);
const placeholderId = (owner: VaultPath, text: string) => `?${owner}#${text.toLowerCase()}`;

interface Draft {
  kind: RelationKind;
  from: string;
  to: string;
  labelFrom: string;
  labelTo: string;
  /** Overrides the kind's: a property its type doesn't define is a plain link. */
  category?: string;
  backwards: boolean;
  valence?: number;
  feelings?: { from?: number; to?: number };
  reasons: string[];
  variant?: string;
  truth: boolean;
  public: boolean;
  claim: boolean;
  beliefs: VaultPath[];
  /** The note itself says who holds it: other notes' claims don't change that. */
  explicit?: boolean;
  since?: number;
  until?: number;
  source: RelationSource;
}

/**
 * Build the relation graph as of `t` (null: timeless, everything that is ever true).
 * - Property relations use the value in force at t (the same rule as everywhere else, DESIGN.md §9.4).
 * - Relationship notes hold while the note does (`fc-date` to `fc-end`).
 * - A relation holds while both ends exist; a `lasting` kind (parent) holds once both have existed.
 * - `perspective` picks whose version it is (perspective.ts); the default is the truth.
 */
export function buildRelationGraph(vault: Vault, t: Cursor, perspective: Perspective = TRUTH): RelationGraph {
  const reg = vault.relations;
  const kinds = new Map(reg.kinds);
  const g = new RelationGraph(t, kinds, perspective);
  const drafts: Draft[] = [];
  // claims by the end that makes them: "kind|role|path"
  const claims = new Map<string, Claim>();
  const time = vault.time;

  const noteNode = (n: NoteRecord): string => {
    if (!g.nodes.has(n.path)) g.nodes.set(n.path, { id: n.path, title: n.title, path: n.path });
    return n.path;
  };
  const existsAt = (id: string, lasting: boolean): boolean => {
    if (t === null) return true;
    const node = g.nodes.get(id);
    const n = node?.path ? vault.get(node.path) : undefined;
    if (!n) return true;   // placeholders and missing notes have no dates
    const s = time.noteTime(n);
    return lasting ? t >= s.from : t >= s.from && t <= s.to;
  };
  /** The node a value in a link list names, or undefined (an attachment, an empty value). */
  const nodeFor = (owner: NoteRecord, v: unknown, placeholders: boolean): { id: string; secret: boolean } | undefined => {
    if (typeof v !== "string") return undefined;
    const m = WIKILINK.exec(v);
    if (m) {
      const name = m[1].trim();
      const p = vault.resolve(name);
      const target = p ? vault.get(p) : undefined;
      if (target) return { id: noteNode(target), secret: vault.isSecret(target) };
      if (vault.resolveAsset(name)) return undefined;
      const id = `!${name.toLowerCase()}`;
      if (!g.nodes.has(id)) g.nodes.set(id, { id, title: name, missing: true });
      return { id, secret: false };
    }
    const text = v.trim();
    if (!placeholders || !text) return undefined;
    const id = placeholderId(owner.path, text);
    if (!g.nodes.has(id)) g.nodes.set(id, { id, title: text, placeholder: true, owner: owner.path });
    return { id, secret: false };
  };
  const kindIssue = new Set<string>();
  const kindFor = (word: string, where: VaultPath, what: string): RelationKind => {
    const k = findKind(reg, word);
    if (k) return k;
    if (!kindIssue.has(word + "|" + where)) { kindIssue.add(word + "|" + where); g.issues.push({ path: where, message: `${what}: no relation kind "${word}" (add it to relations.yaml)` }); }
    const a = autoKind(word, word, false);
    if (!kinds.has(a.id)) kinds.set(a.id, a);
    return kinds.get(a.id)!;
  };

  // the kind of a property without `kind`: from the first type, by name, that defines it as a link, so the
  // order notes are read in doesn't matter. The labels on a relation are those of its own note's type.
  const defined = new Map<string, FieldDef>();
  for (const type of vault.schemas.types()) for (const f of vault.schemas.resolve(type)?.fields ?? [])
    if ((f.type === "link" || f.type === "links") && !f.kind && !defined.has(f.name)) defined.set(f.name, f);

  // ---- property relations ----
  for (const n of vault.notes.values()) {
    if (vault.schemas.isA(n.type, "relationship")) continue;   // read below, as a whole
    const ownerSecret = vault.isSecret(n);
    const own = claimsOf(vault, n);
    for (const c of own) claims.set(`${c.kind}|${c.role}|${n.path}`, c);
    const replaced = new Set(own.map((c) => c.truth));
    const bases = new Set(Object.keys(n.data).map((k) => (k.includes("@") ? k.slice(0, k.indexOf("@")) : k)));
    for (const base of bases) {
      if (NOT_RELATIONS.has(base) || base.startsWith("fc-")) continue;
      const field = vault.schemas.field(n.type, base);
      const linkField = field?.type === "link" || field?.type === "links";
      if (field && !linkField) continue;
      // the value in force at t; timeless: every value it ever has (plain and dated)
      const dated = time.noteTime(n).changes.get(base) ?? [];
      const versions: { key: string; value: unknown; since?: number }[] = t === null
        ? [...(base in n.data ? [{ key: base, value: n.data[base] }] : []), ...dated.map((d) => ({ key: d.key, value: d.value, since: d.day }))]
        : (() => { const eff = time.effectiveKey(n, base, t); return eff ? [{ key: eff, value: time.valueAt(n, base, t), since: dated.find((d) => d.key === eff)?.day }] : []; })();
      if (!versions.some((x) => asList(x.value).length)) continue;
      if (!linkField && !versions.some((x) => asList(x.value).some((y) => typeof y === "string" && WIKILINK.test(y)))) continue;
      let kind: RelationKind;
      if (field?.kind) kind = kindFor(field.kind, n.path, `${base}`);
      else {
        const def = defined.get(base);
        if (!kinds.has(base)) kinds.set(base, autoKind(base, def?.relation, def?.symmetric === true, def?.line, def ? "other" : "link"));
        kind = kinds.get(base)!;
      }
      const inverse = field?.inverse === true && !kind.symmetric;
      const auto = kind.auto === true;
      const words = field?.relation ?? (field?.kind ? undefined : base);   // never another type's words
      // labels: the field's `relation` is the owner's words; the kind gives the other end's
      const ownerLabel = words ?? (inverse ? kind.inverse ?? kind.label : kind.label);
      const otherLabel = auto ? words ?? kind.label : kind.symmetric ? kind.label : inverse ? kind.label : kind.inverse ?? kind.label;
      const otherBackwards = auto ? !kind.symmetric : !kind.symmetric && (inverse ? false : !kind.inverse);
      const claim = !!field?.claims;
      const secret = !vault.player && (field?.secret === true || vault.config.secretProperties.includes(base) || kind.secret || ownerSecret || replaced.has(base));
      const ownerId = noteNode(n);
      for (const ver of versions) for (const item of asList(ver.value)) {
        const other = nodeFor(n, item, linkField && !!field?.kind);
        if (!other || other.id === ownerId) continue;
        const from = inverse ? other.id : ownerId, to = inverse ? ownerId : other.id;
        drafts.push({
          kind, from, to, category: field ? undefined : "link",
          labelFrom: inverse ? otherLabel : ownerLabel,
          labelTo: inverse ? ownerLabel : otherLabel,
          backwards: inverse ? false : otherBackwards,
          reasons: [], truth: !claim, public: !secret && !other.secret && !(claim && vault.player), claim, beliefs: [], since: ver.since,
          source: { kind: "property", path: n.path, key: ver.key },
        });
      }
    }
  }

  // ---- relationship notes ----
  for (const n of vault.notes.values()) {
    if (!vault.schemas.isA(n.type, "relationship")) continue;
    if (!time.exists(n, t)) continue;
    const kind = kindFor(noteKind(vault, n), n.path, "kind");
    const held = heldBy(vault, n);
    for (const message of held.errors) g.issues.push({ path: n.path, message });
    const span = time.noteTime(n);
    const given = (key: string) => { const v = n.data[key]; return typeof v === "number" && Number.isFinite(v) ? Math.max(-3, Math.min(3, v)) : undefined; };
    // the first one named feels valence-a about the second, who feels valence-b back
    const va = given("valence-a"), vb = given("valence-b");
    const valence = given("valence") ?? (va !== undefined && vb !== undefined ? (va + vb) / 2 : va ?? vb ?? kind.valence);
    const reasons = strList(n.data.reasons);
    const variant = typeof n.data.variant === "string" ? n.data.variant.trim() || undefined : undefined;
    const member = (v: unknown) => nodeFor(n, v, true);
    const base = { reasons, variant, valence, truth: held.truth, public: held.public, claim: !held.truth && held.public, beliefs: held.beliefs, explicit: held.explicit, since: Number.isFinite(span.from) ? span.from : undefined, until: Number.isFinite(span.to) ? span.to : undefined, source: { kind: "note", path: n.path } as RelationSource };
    let hiddenEnds = false;
    const push = (k: RelationKind, a: { id: string; secret: boolean }, b: { id: string; secret: boolean }, extra: Partial<Draft> = {}) => {
      if (a.id === b.id) return;
      drafts.push({ ...base, kind: k, from: a.id, to: b.id, labelFrom: k.label, labelTo: k.symmetric ? k.label : k.inverse ?? k.label, backwards: !k.symmetric && !k.inverse, ...extra, public: base.public && !hiddenEnds && !a.secret && !b.secret });
    };
    const members = MEMBER_KEYS.flatMap((k) => asList(time.valueAt(n, k, t))).map(member).filter((x): x is { id: string; secret: boolean } => !!x);
    const from = asList(time.valueAt(n, "from", t)).map(member).filter((x): x is { id: string; secret: boolean } => !!x);
    const to = asList(time.valueAt(n, "to", t)).map(member).filter((x): x is { id: string; secret: boolean } => !!x);
    // with one end secret, the note would name what it is about: players don't get it (secrets.ts)
    const ends = [...members, ...from, ...to];
    hiddenEnds = ends.length > 1 && ends.filter((x) => !x.secret).length < 2;
    const feelings = va === undefined && vb === undefined ? undefined : { from: va, to: vb };
    if (feelings && ends.length !== 2) g.issues.push({ path: n.path, message: "valence-a and valence-b need exactly two members" });
    const two = ends.length === 2 ? { feelings } : {};
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) push(kind, members[i], members[j], two);
    for (const a of from) for (const b of to) push(kind, a, b, two);
    // a union's children: the parent kind from each partner to each child
    const children = asList(time.valueAt(n, "children", t)).map(member).filter((x) => !!x);
    const parent = [...reg.kinds.values()].find((k) => k.layout === "descent");
    if (parent && children.length) {
      const partners = members.length ? members : from;
      for (const p of partners) for (const c of children) push(parent, p, c!, { valence: undefined, reasons: [], since: undefined, until: undefined, variant: undefined });
    }
  }

  // ---- a claim outranks what other notes say about the same person: their version is the truth, and secret ----
  if (claims.size) for (const d of drafts) {
    if (d.explicit) continue;
    for (const [end, other] of [[d.from, d.to], [d.to, d.from]]) {
      const c = claims.get(`${d.kind.id}|${d.kind.symmetric ? "any" : end === d.from ? "from" : "to"}|${end}`);
      if (!c || (d.source.kind === "property" && d.source.path === end)) continue;
      const x = g.nodes.get(other)!;
      const claimed = c.others.has(x.path ?? x.title.toLowerCase());
      if (claimed) { d.truth = false; d.claim = true; } else d.public = false;
    }
  }

  // ---- merge: one relation per kind and pair (both directions for symmetric kinds) ----
  const merged = new Map<string, Relation>();
  for (const d of drafts) {
    if (!existsAt(d.from, d.kind.lasting) || !existsAt(d.to, d.kind.lasting)) continue;
    const [a, b] = d.kind.symmetric && d.from > d.to ? [d.to, d.from] : [d.from, d.to];
    const id = `${d.kind.id}|${a}|${b}`;
    const prev = merged.get(id);
    const feelings = d.feelings && (a === d.from ? d.feelings : { from: d.feelings.to, to: d.feelings.from });
    if (!prev) {
      merged.set(id, {
        id, kind: d.kind.id, from: a, to: b, symmetric: d.kind.symmetric, category: d.category ?? d.kind.category,
        labelFrom: a === d.from ? d.labelFrom : d.labelTo, labelTo: a === d.from ? d.labelTo : d.labelFrom, backwards: d.backwards,
        valence: d.valence ?? d.kind.valence, ...(feelings ? { feelings } : {}), reasons: [...d.reasons], variant: d.variant,
        secret: false, truth: d.truth, public: d.public, claim: d.claim, beliefs: [...d.beliefs], derived: false,
        since: d.since, until: d.until, sources: [d.source],
      });
      continue;
    }
    prev.sources.push(d.source);
    if (prev.category === "link" && !d.category) {     // a defined property says more than an undefined one
      prev.category = d.kind.category;
      prev.labelFrom = a === d.from ? d.labelFrom : d.labelTo; prev.labelTo = a === d.from ? d.labelTo : d.labelFrom; prev.backwards = d.backwards;
    }
    prev.truth ||= d.truth;
    prev.public ||= d.public;                         // public as soon as one place says it openly
    prev.claim ||= d.claim;
    for (const b of d.beliefs) if (!prev.beliefs.includes(b)) prev.beliefs.push(b);
    for (const r of d.reasons) if (!prev.reasons.includes(r)) prev.reasons.push(r);
    if (d.source.kind === "note") {                    // a relationship note says more than a property
      if (d.valence !== undefined) prev.valence = d.valence;
      if (feelings) prev.feelings = feelings;
      prev.variant = d.variant ?? prev.variant;
      prev.since = d.since ?? prev.since; prev.until = d.until ?? prev.until;
    } else if (d.since !== undefined && (prev.since === undefined || d.since < prev.since) && !prev.sources.some((x) => x.kind === "note")) prev.since = d.since;
  }
  const all = [...merged.values()];
  for (const r of all) r.secret = !vault.player && !r.public;
  if (perspective === TRUTH) {
    for (const r of all) if (r.truth) g.edges.push(r); else if (r.claim || r.beliefs.length) g.claims.push(r);
  } else if (perspective === PUBLIC) g.edges.push(...all.filter((r) => r.public));
  else g.edges.push(...versionOf(vault, g, all, perspective));

  deriveDescent(vault, g, kinds);
  derivePortals(vault, g);
  g.index();
  return g;
}

/**
 * What one side holds to be so: what everyone does, with their own version in its place where they
 * have one: another father for the same child, or another kind of tie between the same two.
 */
function versionOf(vault: Vault, g: RelationGraph, all: Relation[], who: VaultPath): Relation[] {
  const own = all.filter((r) => r.beliefs.includes(who));
  const sex = (id: string) => { const p = g.nodes.get(id)?.path; return p ? String(vault.get(p)!.data.sex ?? "") : ""; };
  const pair = (r: Relation) => [r.from, r.to].sort().join("\n");
  const replaced = (r: Relation) => own.some((o) => {
    if (g.kind(o.kind)?.layout === "descent") return r.kind === o.kind && r.to === o.to && ((o.truth && !r.truth) || (!!sex(o.from) && sex(o.from) === sex(r.from)));
    return r.category === o.category && r.kind !== o.kind && pair(r) === pair(o);
  });
  return [...own, ...all.filter((r) => r.public && !r.beliefs.includes(who) && !replaced(r))];
}

/** One relation for each pair of planes that portals join (PLANES.md §6.3). */
function derivePortals(vault: Vault, g: RelationGraph) {
  const kind = g.kind("portals");
  if (!kind) return;
  const open = (n: NoteRecord) => !vault.isSecret(n) && !vault.isSecretProperty(n, "leads-to");
  const node = (path: VaultPath) => { if (!g.nodes.has(path)) g.nodes.set(path, { id: path, title: vault.get(path)!.title, path }); return vault.get(path)!; };
  const all = planeLinks(vault, g.at, vault.player || g.perspective === TRUTH ? undefined : open);
  for (const l of all) {
    const ends = [node(l.a), node(l.b)], hidden = !vault.player && ends.some((n) => vault.isSecret(n));
    if (hidden && g.perspective !== TRUTH) continue;
    if (!ends.every((n) => vault.time.exists(n, g.at))) continue;
    const known = !hidden && (vault.player || l.portals.some((p) => open(vault.get(p.path)!)));
    const label = l.portals.length > 1 ? `${l.portals.length} portals` : kind.label;
    g.edges.push({
      id: `portals|${l.a}|${l.b}`, kind: "portals", from: l.a, to: l.b, symmetric: !l.oneWay, category: kind.category,
      labelFrom: l.oneWay ? `${label} to` : label, labelTo: l.oneWay ? `${label} from` : label, backwards: false,
      reasons: [], secret: !known, truth: true, public: known, claim: false, beliefs: [], derived: true,
      sources: [{ kind: "derived", rule: "portals", via: l.portals.map((p) => p.path) }], portals: l.portals, state: l.state,
    });
  }
}

/** Birth order on parent links, and derived siblings (full and half) from shared parents. */
function deriveDescent(vault: Vault, g: RelationGraph, kinds: Map<string, RelationKind>) {
  const descent = new Set([...kinds.values()].filter((k) => k.layout === "descent").map((k) => k.id));
  if (!descent.size) return;
  const parentsOf = new Map<string, Relation[]>();
  const childrenOf = new Map<string, Relation[]>();
  for (const e of g.edges) {
    if (!descent.has(e.kind)) continue;
    if (!parentsOf.has(e.to)) parentsOf.set(e.to, []);
    parentsOf.get(e.to)!.push(e);
    if (!childrenOf.has(e.from)) childrenOf.set(e.from, []);
    childrenOf.get(e.from)!.push(e);
  }
  // birth order: `birth-order` on the child, else its start date, else its title
  const born = (id: string) => {
    const n = g.nodes.get(id)?.path ? vault.get(g.nodes.get(id)!.path!) : undefined;
    const bo = n?.data["birth-order"];
    return { order: typeof bo === "number" ? bo : Infinity, from: n ? vault.time.noteTime(n).from : Infinity, title: g.nodes.get(id)?.title ?? id };
  };
  for (const list of childrenOf.values()) {
    // `birth-order` counts within one couple's children: order those first, then merge the couples by date
    const couples = new Map<string, Relation[]>();
    for (const e of list) {
      const key = (parentsOf.get(e.to) ?? []).map((p) => p.from).sort().join("|");
      (couples.get(key) ?? couples.set(key, []).get(key)!).push(e);
    }
    const queues = [...couples.values()].map((c) => c.map((e) => ({ e, b: born(e.to) })).sort((a, b) =>
      (a.b.order === b.b.order ? 0 : a.b.order - b.b.order) || (a.b.from === b.b.from ? 0 : a.b.from - b.b.from) || a.b.title.localeCompare(b.b.title)));
    const sorted: Relation[] = [];
    // a couple's next child is due by the earliest birth it has left, whatever its order says
    const head = (q: typeof queues[number]) => Math.min(...q.map((x) => (Number.isFinite(x.b.from) ? x.b.from : Infinity)));
    while (queues.some((q) => q.length)) {
      const best = queues.filter((q) => q.length).reduce((a, b) => {
        const x = head(a), y = head(b);
        return (x === y ? (a[0].b.order === b[0].b.order ? a[0].b.title.localeCompare(b[0].b.title) : a[0].b.order - b[0].b.order) : x - y) <= 0 ? a : b;
      });
      sorted.push(best.shift()!.e);
    }
    sorted.forEach((e, i) => { e.order = i + 1; });
  }
  const sibling = kinds.get("sibling");
  if (!sibling) return;
  const seen = new Set<string>();
  for (const kids of childrenOf.values()) {
    for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
      const [a, b] = kids[i].to < kids[j].to ? [kids[i].to, kids[j].to] : [kids[j].to, kids[i].to];
      const id = `sibling|${a}|${b}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const pa = new Set((parentsOf.get(a) ?? []).map((e) => e.from)), pb = new Set((parentsOf.get(b) ?? []).map((e) => e.from));
      const full = pa.size === pb.size && [...pa].every((x) => pb.has(x));
      const via = [...(parentsOf.get(a) ?? []), ...(parentsOf.get(b) ?? [])].filter((e) => pa.has(e.from) && pb.has(e.from));
      const label = full ? sibling.label : `half-${sibling.label}`;
      g.edges.push({
        id, kind: "sibling", from: a, to: b, symmetric: true, category: sibling.category, labelFrom: label, labelTo: label, backwards: false,
        reasons: [], variant: full ? undefined : "half", secret: via.some((e) => e.secret),
        truth: via.every((e) => e.truth), public: via.every((e) => e.public), claim: false, beliefs: [], derived: true,
        sources: [{ kind: "derived", rule: "shared parent", via: via.map((e) => e.id) }],
      });
    }
  }
}
