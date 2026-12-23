/**
 * Boards (RELATIONS.md §5): saved relationship views. A board is a note of type `board` whose
 * properties say what it shows (scope, kinds, layout, cards); its pinned positions and viewport
 * live in a sidecar `<board>.board.json`, linked from the note as `board-file`. The sidecar holds
 * no facts: deleting it only resets the layout.
 */
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Cursor } from "../time.ts";
import type { Vault } from "../vault.ts";
import { compileQuery } from "../query.ts";
import type { Relation, RelationNode } from "./graph.ts";
import { PUBLIC, readPerspective, TRUTH, type Perspective } from "./perspective.ts";
import { LEVELS, rollUp, type Level } from "./rollup.ts";
import { endId } from "./perspective.ts";
import { headingsOf } from "../linking.ts";
import { splitLink } from "../links.ts";
import type { PortalState } from "../planes/portals.ts";
import { splitNote } from "../frontmatter.ts";
import { isFamilyGraph, LAYOUTS, type LayoutGraph, type LayoutName, type Positions } from "./layout.ts";

export const BOARD_FILE_KEY = "board-file";
export const isBoardFile = (p: string) => /\.board\.json$/i.test(p);

export const CARDS = ["auto", "card", "compact"] as const;
export type CardStyle = (typeof CARDS)[number];
export const BOARD_MODES = ["auto", "map", "matrix", "timeline", "free"] as const;
export type BoardMode = (typeof BOARD_MODES)[number];

export interface BoardSettings {
  /** A query in the shared language; empty: every note. */
  scope: string;
  /** Relation kinds to show; empty: all. */
  kinds: string[];
  /** Kinds to leave out (applied after `kinds`). */
  hideKinds: string[];
  layout: LayoutName;
  mode: BoardMode;
  /** A fixed date (frozen board); undefined follows the time cursor. */
  time?: string;
  card: CardStyle;
  /** Properties listed on cards (`ideals`, `power`), or notes that link here with one (`<-material.plane`). */
  cardFields: string[];
  labels: boolean;
  /** Also draw plain mentions in the text, as thin grey links. */
  mentions: boolean;
  /** Notes that don't exist at the date stay as faded ghosts instead of leaving. */
  ghosts: boolean;
  /** Show placeholders and links to missing notes. */
  placeholders: boolean;
  /** Notes with no relation on the board. */
  isolated: boolean;
  /** Network: allies closer, enemies apart. */
  valencePull: boolean;
  /** Keep what has ended by the date: the dead and past relations stay, drawn as ended (family trees). */
  past: boolean;
  /** Family: rows by generation, or by birth year (the time cursor is a line across the tree). */
  axis: "generations" | "time";
  /** Family: linked copies of people drawn far from their own parents. */
  copies: boolean;
  /** Only this person's ancestors and descendants (and their partners). */
  bloodline?: string;
  /** Map mode: the map note it is drawn on (none: the world's first map). */
  map?: string;
  /** Map mode: tint territories by how they stand to the selected note. */
  tint: boolean;
  /** Whose version it shows: `truth` (nothing), `public`, or a link to the faction or person whose view it is. */
  perspective?: string;
  /** In the truth: also show what is claimed or believed and isn't so, as dotted lines. */
  claims: boolean;
  /** Map mode: pull lines that run the same way into trunks, when there are many. */
  bundle: boolean;
  /** People, or the houses (and realms) they belong to, with their relations rolled up. */
  level: Level;
  /** Only what is within `hops` steps of this note, laid out around it. */
  center?: string;
  hops: number;
  /** Lines in their kind's colour, or red to green by how the two stand to each other. */
  colors: "kind" | "feeling";
  /** Draw events around the cards that took part in them. */
  stories: boolean;
  /** Events not drawn. */
  hideStories: string[];
  /** Rings: the property that says which ring a card is in, and its values from the middle out. */
  ringBy: string;
  ringOrder: string[];
  /** Rings: the property that orders cards round each ring. Links to headings follow the headings. */
  ringSort?: string;
  /** Rings: link properties; a card that has one sits beside the card it names. */
  ringBeside: string[];
  errors: string[];
}
export const COLORS = ["kind", "feeling"] as const;

export const DEFAULT_BOARD: BoardSettings = {
  scope: "", kinds: [], hideKinds: [], layout: "auto", mode: "auto", card: "auto", cardFields: [],
  labels: true, mentions: false, ghosts: false, placeholders: true, isolated: false, valencePull: true,
  past: false, axis: "generations", copies: true, tint: false, bundle: true, claims: true,
  level: "people", hops: 2, colors: "kind", stories: false, hideStories: [], ringBy: "type", ringOrder: [], ringBeside: [], errors: [],
};
export const AXES = ["generations", "time"] as const;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const list = (v: unknown) => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : String(v).split(","))
  .map((x) => str(x)).filter(Boolean);
const bool = (v: unknown, d: boolean) => (v === true ? true : v === false ? false : d);

/** A board's settings from its note's properties. Anything missing takes the default; mistakes are listed. */
export function boardSettings(n: NoteRecord | Record<string, unknown>): BoardSettings {
  const d = "data" in n && typeof (n as NoteRecord).path === "string" ? (n as NoteRecord).data : n as Record<string, unknown>;
  const s: BoardSettings = { ...DEFAULT_BOARD, errors: [] };
  s.scope = str(d.scope);
  s.kinds = list(d.kinds);
  s.hideKinds = list(d["hide-kinds"]);
  const pick = <T extends string>(key: string, values: readonly T[], def: T): T => {
    const v = str(d[key]);
    if (!v) return def;
    if ((values as readonly string[]).includes(v)) return v as T;
    s.errors.push(`${key}: "${v}" isn't one of ${values.join(", ")}`);
    return def;
  };
  s.layout = pick("layout", LAYOUTS, "auto");
  s.mode = pick("mode", BOARD_MODES, "auto");
  s.card = pick("card", CARDS, "auto");
  s.time = str(d.time) || undefined;
  s.cardFields = list(d["card-fields"]);
  s.labels = bool(d.labels, true);
  s.mentions = bool(d.mentions, false);
  s.ghosts = bool(d.ghosts, false);
  s.placeholders = bool(d.placeholders, true);
  s.isolated = bool(d.isolated, false);
  s.valencePull = bool(d["valence-pull"], true);
  s.past = bool(d.past, false);
  s.axis = pick("axis", AXES, "generations");
  s.copies = bool(d.copies, true);
  s.bloodline = str(d.bloodline) || undefined;
  if (str(d.map)) s.map = str(d.map);
  s.tint = bool(d.tint, false);
  s.bundle = bool(d.bundle, true);
  if (str(d.perspective)) s.perspective = str(d.perspective);
  s.claims = bool(d.claims, true);
  s.level = pick("level", LEVELS, "people");
  if (str(d.center)) s.center = str(d.center);
  const hops = Number(d.hops ?? 2);
  if (Number.isFinite(hops) && hops >= 1) s.hops = Math.min(9, Math.round(hops)); else s.errors.push("hops should be a number from 1 up");
  s.colors = pick("colors", COLORS, "kind");
  s.stories = bool(d.stories, false);
  s.hideStories = list(d["hide-stories"]);
  s.ringBy = str(d["ring-by"]) || "type";
  s.ringOrder = list(d["ring-order"]);
  if (str(d["ring-sort"])) s.ringSort = str(d["ring-sort"]);
  s.ringBeside = list(d["ring-beside"]);
  for (const f of s.cardFields) if (f.startsWith("<-") && !backField(f)) s.errors.push(`card-fields: "${f}" should be like <-material.plane`);
  return s;
}

// ---------------------------------------------------------------- the sidecar

export interface BoardFile {
  /** Pinned node centres, by node id (a note path or a placeholder id). */
  pins: Positions;
  viewport?: { x: number; y: number; k: number };
  /** People whose descendants are folded away ("+12 descendants"). */
  collapsed?: string[];
}

export function parseBoardFile(text: string | null): { file: BoardFile; errors: string[] } {
  const file: BoardFile = { pins: {} };
  if (!text || !text.trim()) return { file, errors: [] };
  let raw: any;
  try { raw = JSON.parse(text); } catch (e) { return { file, errors: ["the board file can't be read: " + (e instanceof Error ? e.message : String(e))] }; }
  const errors: string[] = [];
  if (raw?.pins && typeof raw.pins === "object") {
    for (const [id, p] of Object.entries<any>(raw.pins)) {
      if (Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === "number" && Number.isFinite(x))) file.pins[id] = { x: p[0], y: p[1] };
      else errors.push(`pin ${id} should be [x, y]`);
    }
  }
  const v = raw?.viewport;
  if (v && [v.x, v.y, v.k].every((x) => typeof x === "number" && Number.isFinite(x)) && v.k > 0) file.viewport = { x: v.x, y: v.y, k: v.k };
  if (Array.isArray(raw?.collapsed)) file.collapsed = raw.collapsed.filter((x: unknown): x is string => typeof x === "string");
  return { file, errors };
}

const r1 = (x: number) => Math.round(x * 10) / 10;

export function writeBoardFile(f: BoardFile): string {
  const pins = Object.fromEntries(Object.entries(f.pins).sort(([a], [b]) => a.localeCompare(b)).map(([id, p]) => [id, [r1(p.x), r1(p.y)]]));
  const out: Record<string, unknown> = { version: 1, pins };
  if (f.viewport) out.viewport = { x: r1(f.viewport.x), y: r1(f.viewport.y), k: Math.round(f.viewport.k * 1000) / 1000 };
  if (f.collapsed?.length) out.collapsed = [...new Set(f.collapsed)].sort();
  return JSON.stringify(out, null, 2) + "\n";
}

/** A board note's sidecar: its path (if it has one) and contents. */
export function boardFileFor(vault: Vault, boardPath: VaultPath): { path?: VaultPath; file: BoardFile; errors: string[] } {
  const v = vault.get(boardPath)?.data[BOARD_FILE_KEY];
  const path = typeof v === "string" && v.trim() ? vault.resolveAsset(v) : undefined;
  if (!path) return { file: { pins: {} }, errors: typeof v === "string" && v.trim() ? [`${BOARD_FILE_KEY}: no file ${v}`] : [] };
  return { path, ...parseBoardFile(vault.fileText(path)) };
}

// ---------------------------------------------------------------- what a board draws

export interface BoardNode {
  id: string;
  title: string;
  path?: VaultPath;
  type?: string;
  placeholder?: boolean;
  missing?: boolean;
  /** Not there at the board's date (drawn faded, with `ghosts`). */
  absent?: boolean;
  secret?: boolean;
  /** Second line: life span or founding dates, and the type. */
  subtitle?: string;
  /** Card lines from `card-fields`. */
  lines: { key: string; text: string }[];
  /** Relations to notes outside the board. */
  outside: number;
  /** Its house (a cluster relation: member of). */
  group?: { id: string; title: string };
  /** Start (birth) day. */
  born?: number;
  /** Ended (died) by the board's date: drawn desaturated, with †. */
  ended?: boolean;
  /** ♂ or ♀, from `sex`. */
  sex?: string;
  /** Has led or held something (👑), and what; `now` if at the board's date. */
  crown?: { what: string; now: boolean };
  /** Descendants folded away under this card. */
  folded?: number;
  /** Rings: which ring, its place round it, and the card it sits beside. */
  ring?: number;
  seq?: number;
  beside?: string;
  w: number;
  h: number;
}

export interface BoardEdge {
  id: string;
  from: string;
  to: string;
  kind: string;
  label: string;
  /** The `to` end's words, for hover ("child of"). */
  labelTo: string;
  directed: boolean;
  category: string;
  color?: string;
  dash?: boolean;
  width?: number;
  valence?: number;
  reasons: string[];
  secret: boolean;
  derived: boolean;
  mention?: boolean;
  /** Over by the board's date (with `past`): drawn faded. */
  ended?: boolean;
  /** marriage, betrothal, affair: the kind's union word. */
  unionKind?: string;
  role: "descent" | "hierarchy" | "union" | "cluster" | "band" | "none";
  /** Planes joined by portals: how they are at the date, which its line shows. */
  state?: PortalState;
  rel?: Relation;
  /** Rolled up: the relations between people it stands for. */
  parts?: Relation[];
}

/** An event some of the board's notes took part in. */
export interface BoardStory { id: VaultPath; title: string; members: string[]; when?: number; secret: boolean; hidden: boolean }

export interface BoardData {
  nodes: BoardNode[];
  edges: BoardEdge[];
  /** Claims and beliefs that aren't so, between cards on the board: drawn, but not laid out. */
  ghosts: BoardEdge[];
  /** Whose version this is. */
  perspective: Perspective;
  /** The board names a perspective that isn't there. */
  perspectiveError?: string;
  /** With `stories`: events with two or more of these notes in them. */
  stories: BoardStory[];
  /** The note in the middle, when the board is about one note. */
  center?: string;
  /** Kinds on the board before the kind filter, with counts (for the filter list). */
  kindCounts: Map<string, number>;
  /** Too many notes: the best connected were kept. */
  capped: boolean;
  /** The query didn't compile. */
  scopeError?: string;
  at: Cursor;
  /** Mostly parents, children and partners: laid out as a family tree by auto. */
  family: boolean;
  /** Rings: their names, by number. */
  rings?: { ring: number; label: string }[];
}

export const MAX_BOARD_NODES = 700;
const NOT_ON_BOARDS = new Set(["map", "calendar", "board"]);

const textOf = (v: unknown): string => {
  if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join(", ");
  if (typeof v === "string") return v.replace(/!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_, a: string, b?: string) => b || a);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "";
};

/** `<-material.plane`: notes of a type that link here with a property. */
const backField = (s: string) => { const m = /^<-\s*([^.\s]+)\.(.+)$/.exec(s); return m ? { type: m[1], key: m[2].trim() } : undefined; };

/** How a line for portals looks: full for open, broken for "open if", dotted when nobody can say, faint when closed. */
export function portalLine(state: PortalState): { dash?: string; opacity: number; color?: string } {
  if (state === "open") return { opacity: 1 };
  if (state === "needs") return { dash: "9 5", opacity: 1 };
  if (state === "unpredictable" || state === "sometimes") return { dash: "1.5 6", opacity: 1 };
  return { dash: "3 7", opacity: 0.45, ...(state === "unknown" ? { color: "#ff9f43" } : {}) };
}

/** What lies in a band: `encompasses` and its like, drawn round the cards they name instead of as lines. */
export function bandsOf(d: BoardData): { id: string; title: string; label: string; color?: string; members: string[]; secret: boolean }[] {
  const out = new Map<string, ReturnType<typeof bandsOf>[number]>(), title = new Map(d.nodes.map((n) => [n.id, n.title]));
  for (const e of d.edges) if (e.role === "band") {
    const key = `${e.from}|${e.kind}`, b = out.get(key) ?? { id: e.from, title: title.get(e.from) ?? "", label: e.label, color: e.color, members: [], secret: false };
    out.set(key, b); b.members.push(e.to); b.secret ||= e.secret;
  }
  return [...out.values()];
}

/** Rough text width for card sizing (the layout needs sizes before anything is drawn). */
export const textWidth = (s: string, px = 12) => s.length * px * 0.58;

/**
 * What a board shows at a time: the notes in scope, the relations between them of the kinds asked
 * for, placeholders they lead to, and (optionally) mentions in text. Cards are sized here, so the
 * layout can run before anything is drawn.
 */
export function boardData(vault: Vault, s: BoardSettings, cursor: Cursor, extra: string[] = [], match?: ((n: NoteRecord) => boolean) | null, collapsed: string[] = []): BoardData {
  const t = s.time ? ((): Cursor => { const r = vault.calendars.parse(s.time!); return "error" in r ? cursor : r.from; })() : cursor;
  // players' copies hold only their own version already
  const asked = vault.player ? TRUTH : readPerspective(vault, s.perspective);
  const perspective = asked ?? PUBLIC;   // unknown: the version with nothing secret in it
  const perspectiveError = asked === undefined ? `no note "${s.perspective}"` : undefined;
  const gm = perspective === TRUTH;
  const now = vault.relationGraph(t, perspective);
  // with `past`, every relation that began by the date (the timeless graph, cut at t)
  const past = s.past && t !== null;
  const g = past ? vault.relationGraph(null, perspective) : now;
  const began = (e: Relation) => !past || e.since === undefined || e.since <= t!;
  const startedBy = (n: NoteRecord) => !past || vault.time.noteTime(n).from <= t!;
  let scopeError: string | undefined;
  let test: (n: NoteRecord) => boolean = () => true;
  if (s.scope) {
    const q = compileQuery(s.scope, vault.queryContext(t, perspective));
    if (q.ok) test = q.test as (n: NoteRecord) => boolean; else scopeError = q.error;
  }
  const extraSet = new Set(extra);
  const linkOf = (v: string) => { const m = /\[\[([^\]|#]+)/.exec(v), p = vault.resolve((m ? m[1] : v).trim()); return p && vault.get(p) ? p : undefined; };
  const centre = s.center ? linkOf(s.center) : undefined;
  if (s.center && !centre) scopeError ??= `no note "${s.center.replace(/^\[\[|\]\]$/g, "")}" to put in the middle`;
  if (centre) extraSet.add(centre);
  let inScope = new Set<string>();
  for (const n of vault.notes.values()) {
    if (NOT_ON_BOARDS.has(n.type) || vault.schemas.isA(n.type, "relationship")) continue;
    // someone else's version: a secret note only if they have a relation with it
    if (!gm && vault.isSecret(n) && !g.of(n.path).some((r) => r.rel.beliefs.includes(perspective))) continue;
    if (!extraSet.has(n.path) && (!test(n) || (match && !match(n)))) continue;
    inScope.add(n.path);
  }
  const want = (kind: string) => (!s.kinds.length || s.kinds.includes(kind)) && !s.hideKinds.includes(kind);
  const alive = (e: Relation) => began(e) && !(past && [e.from, e.to].some((x) => { const n = vault.get(x); return !!n && !startedBy(n); }));
  const rolled = s.level === "people" ? undefined : rollUp(vault, g, s.level, inScope, alive);
  if (rolled) inScope = rolled.scope;
  const relations = rolled ? rolled.edges : g.edges;
  /** A rolled-up relation is wanted when it, or a relation it stands for, is. */
  const wantRel = (e: Relation) => want(e.kind) || (!s.hideKinds.includes(e.kind) && !!rolled?.parts.get(e.id)?.some((x) => want(x.kind)));
  const kindCounts = new Map<string, number>();
  const edges: BoardEdge[] = [];
  const outside = new Map<string, number>();
  const placeholders = new Map<string, RelationNode>();
  const onBoard = (n: RelationNode | undefined) => !!n && (n.path ? inScope.has(n.path) : s.placeholders);
  for (const e of relations) {
    if (!began(e)) continue;
    const a = g.nodes.get(e.from), b = g.nodes.get(e.to);
    if (past && [a, b].some((x) => x?.path && !startedBy(vault.get(x.path)!))) continue;
    const ina = onBoard(a), inb = onBoard(b);
    // placeholders and missing notes count only when they hang off a note in scope
    const aNote = !!a?.path, bNote = !!b?.path;
    if (!ina && !inb) continue;
    if ((!aNote && !inb) || (!bNote && !ina) || (!aNote && !bNote)) continue;
    if (!ina || !inb) {
      if (wantRel(e) && e.category !== "link") { const inside = ina ? e.from : e.to; outside.set(inside, (outside.get(inside) ?? 0) + 1); }
      continue;
    }
    if (e.category === "link" && !s.mentions) continue;   // plain property links count as mentions
    kindCounts.set(e.kind, (kindCounts.get(e.kind) ?? 0) + 1);
    if (!wantRel(e)) continue;
    if (!aNote) placeholders.set(a!.id, a!);
    if (!bNote) placeholders.set(b!.id, b!);
    edges.push(edgeOf(e));
  }
  function edgeOf(e: Relation): BoardEdge {
    const k = g.kind(e.kind);
    const cat = vault.relations.categories.get(e.category);
    return {
      id: e.id, from: e.from, to: e.to, kind: e.kind, label: e.labelFrom, labelTo: e.labelTo, directed: !e.symmetric,
      category: e.category, ...(e.state ? { state: e.state } : {}), color: k?.style.color ?? cat?.color, dash: k?.style.dash, width: k?.style.width,
      valence: e.valence, reasons: e.reasons, secret: e.secret, derived: e.derived, role: (k?.layout ?? "none") as BoardEdge["role"], rel: e,
      ended: past && e.until !== undefined && e.until < t!, unionKind: k?.unionKind,
      ...(rolled?.parts.has(e.id) ? { parts: rolled.parts.get(e.id) } : {}),
    };
  }
  const ghosts: BoardEdge[] = [];
  if (s.claims && gm) for (const e of g.claims) {
    const a = g.nodes.get(e.from), b = g.nodes.get(e.to);
    if (!began(e) || !onBoard(a) || !onBoard(b) || (!a?.path && !b?.path)) continue;
    if (past && [a, b].some((x) => x?.path && !startedBy(vault.get(x.path)!))) continue;
    if (!want(e.kind)) { if (!kindCounts.has(e.kind)) kindCounts.set(e.kind, 0); continue; }
    for (const x of [a!, b!]) if (!x.path) placeholders.set(x.id, x);
    ghosts.push(edgeOf(e));
  }
  if (s.mentions) {
    const seen = new Set(edges.map((e) => (e.from < e.to ? `${e.from}\n${e.to}` : `${e.to}\n${e.from}`)));
    for (const path of inScope) {
      const n = vault.get(path)!;
      if (!gm) break;   // a note's text is the GM's
      for (const l of n.links) {
        if (l.source !== "body" || l.embed) continue;
        const to = vault.resolve(l.target);
        if (!to || to === path || !inScope.has(to)) continue;
        const key = path < to ? `${path}\n${to}` : `${to}\n${path}`;
        if (seen.has(key)) continue;
        seen.add(key);
        kindCounts.set("mentions", (kindCounts.get("mentions") ?? 0) + 1);
        if (!want("mentions")) continue;
        edges.push({ id: `mentions|${key}`, from: path, to, kind: "mentions", label: "mentions", labelTo: "mentioned by", directed: true, category: "link", color: "#8b949e", dash: true, width: 0.8, reasons: [], secret: false, derived: false, mention: true, role: "none" });
      }
    }
  }
  // a bloodline: the person's ancestors and descendants, and their partners
  let shown = edges;
  if (s.bloodline) {
    const m = /\[\[([^\]|#]+)/.exec(s.bloodline);
    const root = vault.resolve((m ? m[1] : s.bloodline).trim());
    if (root) {
      const up = new Map<string, string[]>(), down = new Map<string, string[]>();
      for (const e of edges) if (e.role === "descent") { (down.get(e.from) ?? down.set(e.from, []).get(e.from)!).push(e.to); (up.get(e.to) ?? up.set(e.to, []).get(e.to)!).push(e.from); }
      const walk = (start: string, next: Map<string, string[]>) => { const out = new Set<string>([start]); const q = [start]; for (let h = 0; h < q.length; h++) for (const x of next.get(q[h]) ?? []) if (!out.has(x)) { out.add(x); q.push(x); } return out; };
      const desc = walk(root, down), keep = new Set([...walk(root, up), ...desc]);
      for (const e of edges) if (e.role === "union") { if (desc.has(e.from)) keep.add(e.to); if (desc.has(e.to)) keep.add(e.from); }
      shown = edges.filter((e) => keep.has(e.from) && keep.has(e.to));
    }
  }
  // one note's world: what is within a few steps of it. A house on the way doesn't bring in all its members
  if (centre && inScope.has(centre)) {
    const next = new Map<string, BoardEdge[]>();
    for (const e of shown) for (const id of [e.from, e.to]) (next.get(id) ?? next.set(id, []).get(id)!).push(e);
    const near = new Set([centre]);
    let row = [centre];
    for (let d = 0; d < s.hops && row.length; d++) {
      const out: string[] = [];
      for (const id of row) for (const e of next.get(id) ?? []) {
        const o = e.from === id ? e.to : e.from;
        if (near.has(o)) continue;
        if (id !== centre && e.to === id && (e.role === "cluster" || e.kind === "leads")) continue;
        near.add(o); out.push(o);
      }
      row = out;
    }
    shown = shown.filter((e) => near.has(e.from) && near.has(e.to));
  }
  // folded descendants: everyone below a collapsed card, and partners who are only there through them
  const folded = new Map<string, number>();
  if (collapsed.length) {
    const down = new Map<string, string[]>();
    for (const e of shown) if (e.role === "descent") (down.get(e.from) ?? down.set(e.from, []).get(e.from)!).push(e.to);
    const gone = new Set<string>();
    const fold = new Set(collapsed);
    for (const c of collapsed) {
      const seen = new Set<string>(), q = [...(down.get(c) ?? [])];
      for (let h = 0; h < q.length; h++) { if (seen.has(q[h]) || q[h] === c) continue; seen.add(q[h]); q.push(...(down.get(q[h]) ?? [])); }
      if (seen.size) folded.set(c, seen.size);
      for (const x of seen) if (!fold.has(x)) gone.add(x);
    }
    for (let changed = true; changed;) {
      changed = false;
      const nb = new Map<string, Set<string>>();
      for (const e of shown) { if (gone.has(e.from) && gone.has(e.to)) continue; (nb.get(e.from) ?? nb.set(e.from, new Set()).get(e.from)!).add(e.to); (nb.get(e.to) ?? nb.set(e.to, new Set()).get(e.to)!).add(e.from); }
      for (const [id, ns] of nb) if (!gone.has(id) && !fold.has(id) && [...ns].every((x) => gone.has(x))) { gone.add(id); changed = true; }
    }
    shown = shown.filter((e) => !gone.has(e.from) && !gone.has(e.to));
  }
  const family = isFamilyGraph({ edges: shown });
  // the nodes: notes in scope that exist (or ghosts), joined to something unless isolated ones are wanted
  const linked = new Set(shown.flatMap((e) => [e.from, e.to]));
  // a claim can bring in a card of its own, unless the board is cut to a bloodline or folded
  if (centre && inScope.has(centre)) linked.add(centre);
  const cut = !!s.bloodline || !!centre || collapsed.length > 0;
  if (!cut) for (const e of ghosts) { linked.add(e.from); linked.add(e.to); }
  for (const e of ghosts) if (!kindCounts.has(e.kind)) kindCounts.set(e.kind, 0);
  const nodes: BoardNode[] = [];
  // lines that come from other notes: who links here with a property
  const back = new Map<string, Map<string, string[]>>();
  for (const f of s.cardFields) {
    const b = backField(f);
    if (!b) continue;
    const m = new Map<string, string[]>();
    back.set(f, m);
    for (const n of vault.notes.values()) {
      if (!vault.schemas.isA(n.type, b.type) || !vault.time.exists(n, t) || (!gm && (vault.isSecret(n) || vault.isSecretProperty(n, b.key)))) continue;
      const v = vault.time.valueAt(n, b.key, t);
      for (const to of new Set((Array.isArray(v) ? v : [v]).map((x) => (typeof x === "string" && /\[\[/.test(x) ? linkOf(x) : undefined)))) if (to) (m.get(to) ?? m.set(to, []).get(to)!).push(n.title);
    }
    for (const l of m.values()) l.sort((a, b2) => a.localeCompare(b2));
  }
  const lineOf = (n: NoteRecord, k: string): { key: string; text: string } => {
    const b = back.get(k);
    if (b) return { key: backField(k)!.type, text: clip((b.get(n.path) ?? []).join(", "), 48) };
    return { key: k, text: n.data[k] !== undefined && (gm || !vault.isSecretProperty(n, k)) ? clip(textOf(vault.time.valueAt(n, k, t)), 48) : "" };
  };
  // compact cards when there will be many: count what is drawn, not what the scope took in
  const drawn = s.isolated ? inScope.size : linked.size;
  const cardStyle = s.card === "auto" ? (drawn > (family ? 400 : 60) ? "compact" : "card") : s.card;
  const clusterOf = (id: string): BoardNode["group"] => {
    const cs = g.of(id).filter((r) => r.rel.from === id && g.kind(r.rel.kind)?.layout === "cluster" && began(r.rel) && r.other.path);
    if (!cs.length) return undefined;
    const pick = cs.reduce((a, b) => ((b.rel.since ?? -Infinity) > (a.rel.since ?? -Infinity) ? b : a));
    return { id: pick.other.id, title: pick.other.title };
  };
  const crownOf = (id: string): BoardNode["crown"] => {
    const isCrown = (kind: string) => kind === "leads" || g.kind(kind)?.badge === "crown";
    const at = now.of(id).find((r) => r.rel.from === id && isCrown(r.rel.kind));
    if (at) return { what: `${at.rel.labelFrom} ${at.other.title}`, now: true };
    const ever = vault.relationGraph(null, perspective).of(id).find((r) => r.rel.from === id && isCrown(r.rel.kind) && (t === null || r.rel.since === undefined || r.rel.since <= t));
    return ever ? { what: `${ever.rel.labelFrom} ${ever.other.title}`, now: false } : undefined;
  };
  const SEX: Record<string, string> = { male: "♂", m: "♂", man: "♂", "♂": "♂", female: "♀", f: "♀", woman: "♀", "♀": "♀" };
  const make = (base: Omit<BoardNode, "w" | "h" | "lines" | "outside"> & { lines?: BoardNode["lines"] }): BoardNode => {
    const lines = base.lines ?? [];
    if (cardStyle === "compact") {
      const w = Math.max(28, textWidth(base.title, 11) + 8);
      return { ...base, lines, outside: outside.get(base.id) ?? 0, w, h: 34 };
    }
    const widest = Math.max(textWidth(base.title, 13), textWidth(base.subtitle ?? "", 11), ...lines.map((l) => textWidth(`${l.key}: ${l.text}`, 11)));
    return { ...base, lines, outside: outside.get(base.id) ?? 0, w: Math.min(260, Math.max(120, widest + 24)), h: 38 + (base.subtitle ? 14 : 0) + lines.length * 15 };
  };
  for (const path of inScope) {
    const n = vault.get(path)!;
    // a ghost (not there at the date) stays if it has relations at some other time
    const ghost = s.ghosts && t !== null && !vault.time.exists(n, t) && vault.relationGraph(null, perspective).of(path).some((r) => want(r.rel.kind) && r.rel.category !== "link");
    if (!linked.has(path) && !s.isolated && !ghost) continue;
    const nt = vault.time.noteTime(n);
    const ended = t !== null && !!nt.end && t > nt.end.from;
    const absent = t !== null && !vault.time.exists(n, t) && !(past && ended);
    if (absent && !s.ghosts) continue;
    const span = spanText(vault, n);
    const lines = cardStyle === "card" ? s.cardFields.map((k) => lineOf(n, k)).filter((l) => l.text) : [];
    const sex = SEX[String(n.data.sex ?? "").trim().toLowerCase()];
    const life = [sex, span].filter(Boolean).join(" ");
    nodes.push(make({
      id: path, title: n.title, path, type: n.type, absent, secret: vault.isSecret(n), lines,
      subtitle: family ? life || undefined : [life, n.type].filter(Boolean).join(" · "),
      group: clusterOf(path), born: nt.start?.from, ended: ended || undefined, sex, crown: crownOf(path), folded: folded.get(path),
    }));
  }
  const present = new Set(nodes.map((n) => n.id));
  for (const p of placeholders.values()) {
    if (!linked.has(p.id)) continue;
    nodes.push(make({ id: p.id, title: p.title, placeholder: p.placeholder, missing: p.missing, subtitle: vault.player ? "" : p.placeholder ? "no note yet" : "missing note" }));
    present.add(p.id);
  }
  for (const n of nodes) if (folded.has(n.id)) n.folded = folded.get(n.id);
  let kept = shown.filter((e) => present.has(e.from) && present.has(e.to));
  let capped = false;
  let finalNodes = nodes;
  if (nodes.length > MAX_BOARD_NODES) {
    const deg = new Map<string, number>();
    for (const e of kept) { deg.set(e.from, (deg.get(e.from) ?? 0) + 1); deg.set(e.to, (deg.get(e.to) ?? 0) + 1); }
    finalNodes = [...nodes].sort((a, b) => (deg.get(b.id) ?? 0) - (deg.get(a.id) ?? 0)).slice(0, MAX_BOARD_NODES);
    const keep = new Set(finalNodes.map((n) => n.id));
    kept = kept.filter((e) => keep.has(e.from) && keep.has(e.to));
    capped = true;
  }
  finalNodes.sort((a, b) => a.id.localeCompare(b.id));
  const there = new Set(finalNodes.map((n) => n.id));
  const rings = s.layout === "rings" ? ringUp(vault, s, finalNodes, t, gm) : undefined;
  const stories: BoardStory[] = [];
  if (s.stories) {
    const off = new Set(s.hideStories.map(linkOf));
    for (const n of vault.notes.values()) {
      if (!vault.schemas.isA(n.type, "event") || (!gm && vault.isSecret(n)) || (!gm && vault.isSecretProperty(n, "participants"))) continue;
      const nt = vault.time.noteTime(n);
      if (t !== null && nt.from > t) continue;
      const v = vault.time.valueAt(n, "participants", t);
      const who = (Array.isArray(v) ? v : [v]).map((x) => endId(vault, x)).filter((x): x is string => !!x).map((x) => (rolled ? rolled.rep(x) ?? x : x));
      const members = [...new Set(who)].filter((x) => there.has(x));
      if (members.length > 1) stories.push({ id: n.path, title: n.title, members, when: nt.start?.from, secret: vault.isSecret(n), hidden: off.has(n.path) });
    }
    stories.sort((a, b) => ((a.when ?? Infinity) === (b.when ?? Infinity) ? 0 : (a.when ?? Infinity) - (b.when ?? Infinity)) || a.title.localeCompare(b.title));
  }
  return { nodes: finalNodes, edges: kept, ghosts: ghosts.filter((e) => there.has(e.from) && there.has(e.to)), perspective, perspectiveError, stories, ...(centre && there.has(centre) ? { center: centre } : {}), kindCounts, capped, scopeError, at: t, family, ...(rings ? { rings } : {}) };
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Which ring each card is in and its place round it (PLANES.md §5.2). */
function ringUp(vault: Vault, s: BoardSettings, nodes: BoardNode[], t: Cursor, gm: boolean): { ring: number; label: string }[] {
  const value = (n: BoardNode, key: string | undefined): unknown => {
    const r = n.path ? vault.get(n.path) : undefined;
    if (!r || !key || (!gm && vault.isSecretProperty(r, key))) return undefined;
    const v = key === "type" ? r.type : vault.time.valueAt(r, key, t);
    return Array.isArray(v) ? v[0] : v;
  };
  const by = new Map(nodes.map((n) => [n, textOf(value(n, s.ringBy)).trim()])), low = (x: string) => x.toLowerCase();
  const names = new Map<string, string>();
  for (const x of [...s.ringOrder, ...[...new Set(by.values())].filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))]) if (!names.has(low(x))) names.set(low(x), x);
  const used = [...names.keys()].filter((k) => [...by.values()].some((v) => low(v) === k));
  const none = [...by.values()].some((v) => !v);
  // round a ring: links to headings by where the heading is, then numbers, then names, then cards without a value
  const headings = new Map<string, Map<string, number>>(), norm = (x: string) => x.toLowerCase().replace(/\s+/g, " ").trim();
  type Key = [number, string, number];
  const keyOf = (n: BoardNode): Key => {
    const v = value(n, s.ringSort);
    if (typeof v === "number") return [1, "", v];
    if (typeof v !== "string" || !v.trim()) return [3, "", 0];
    const m = /\[\[([^\]]+)\]\]/.exec(v), l = m ? splitLink(m[1]) : undefined, path = l?.heading ? vault.resolve(l.target) : undefined;
    if (path && l?.heading) {
      if (!headings.has(path)) headings.set(path, new Map(headingsOf(splitNote(vault.get(path)?.text ?? "").body).map((h, i) => [norm(h.text), i] as [string, number]).reverse()));
      const at = headings.get(path)!.get(norm(l.heading.split("#").pop()!));
      if (at !== undefined) return [0, path, at];
    }
    return Number.isFinite(Number(v)) ? [1, "", Number(v)] : [2, norm(textOf(v)), 0];
  };
  const keys = new Map(nodes.map((n) => [n, keyOf(n)]));
  const order = [...nodes].sort((a, b) => { const x = keys.get(a)!, y = keys.get(b)!; return x[0] - y[0] || x[1].localeCompare(y[1]) || x[2] - y[2] || a.title.localeCompare(b.title); });
  const ids = new Set(nodes.map((n) => n.id));
  order.forEach((n, i) => {
    const v = low(by.get(n)!);
    n.seq = i;
    n.ring = v ? used.indexOf(v) : used.length;
    for (const key of s.ringBeside) {
      const b = value(n, key), m = typeof b === "string" ? /\[\[([^\]]+)\]\]/.exec(b) : null, to = m ? vault.resolve(splitLink(m[1]).target) : undefined;
      if (to && ids.has(to) && to !== n.id) { n.beside = to; break; }
    }
  });
  return [...used.map((k, ring) => ({ ring, label: names.get(k)! })), ...(none ? [{ ring: used.length, label: `no ${s.ringBy}` }] : [])];
}

/** "1319–1355", "from 562", or "" for undated notes. */
function spanText(vault: Vault, n: NoteRecord): string {
  const nt = vault.time.noteTime(n);
  const y = (d: number) => vault.calendars.format(d, "year");
  if (nt.start && nt.end) return `${y(nt.start.from)}–${y(nt.end.from)}`;
  if (nt.start) return nt.history ? y(nt.start.from) : `from ${y(nt.start.from)}`;
  if (nt.end) return `until ${y(nt.end.from)}`;
  return "";
}

/** The board as a layout graph (sizes and edges only). */
export function layoutGraphOf(d: BoardData): LayoutGraph {
  return {
    nodes: d.nodes.map((n) => ({ id: n.id, w: n.w, h: n.h, group: n.group?.id, t: n.born, ...(n.ring !== undefined ? { ring: n.ring, seq: n.seq, beside: n.beside } : {}) })),
    edges: d.edges.filter((e) => e.role !== "band").map((e) => ({
      id: e.id, from: e.from, to: e.to, role: e.role, directed: e.directed, valence: e.valence,
      order: e.rel?.order, unionKind: e.unionKind, derived: (e.derived && !e.parts) || undefined,
    })),
  };
}
