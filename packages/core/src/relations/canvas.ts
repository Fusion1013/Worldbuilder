/**
 * Obsidian Canvas import (RELATIONS.md §10.9): reads a hand-made relation chart and proposes notes
 * and relations. Nothing is written here and the canvas is never changed: the plan holds the
 * mutations, and says in words what was read, what was left out and why.
 *
 * Read by convention (RELATIONS.md §1), each of which can be overridden:
 *   "Name ♂ (1319-1355)" cards → people          small empty nodes → unions (orange: an affair)
 *   numbered edges out of a union → children      labelled edges → relations, "Rivals - History" with reasons
 *   groups → houses, stories or a union's text    empty cards → people without a name
 * Notes that exist already are matched by name: they only gain what they lack.
 */
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Mutation } from "../mutations.ts";
import { newNoteText } from "../mutations.ts";
import type { Vault } from "../vault.ts";
import { findKind } from "./registry.ts";

export interface CanvasNode { id: string; type: string; x: number; y: number; width: number; height: number; color?: string; text?: string; label?: string; file?: string; url?: string }
export interface CanvasEdge { id: string; fromNode: string; toNode: string; label?: string; color?: string }
export interface Canvas { nodes: CanvasNode[]; edges: CanvasEdge[] }

export function parseCanvas(text: string): Canvas | { error: string } {
  let raw: any;
  try { raw = JSON.parse(text.trim() || "{}"); } catch (e) { return { error: `This canvas can't be read: ${(e as Error).message}` }; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "This isn't a canvas file" };
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0), str = (v: unknown) => (typeof v === "string" ? v : undefined);
  const nodes: CanvasNode[] = (Array.isArray(raw.nodes) ? raw.nodes : []).filter((n: any) => n && typeof n.id === "string")
    .map((n: any) => ({ id: n.id, type: str(n.type) ?? "text", x: num(n.x), y: num(n.y), width: num(n.width), height: num(n.height), color: str(n.color), text: str(n.text), label: str(n.label), file: str(n.file), url: str(n.url) }));
  const ids = new Set(nodes.map((n) => n.id));
  const edges: CanvasEdge[] = (Array.isArray(raw.edges) ? raw.edges : []).filter((e: any) => e && ids.has(e.fromNode) && ids.has(e.toNode))
    .map((e: any, i: number) => ({ id: str(e.id) ?? `e${i}`, fromNode: e.fromNode, toNode: e.toNode, label: str(e.label)?.trim() || undefined, color: str(e.color) }));
  return { nodes, edges };
}

export interface PersonCard { name: string; sex?: "male" | "female"; born?: string; died?: string; crown: boolean }

/** "👑Mitya Dorofei ♂️\n(1319-1355)": undefined when the text doesn't read like a person's card. */
export function parsePersonCard(text: string): PersonCard | undefined {
  let s = text.replace(/\uFE0F/g, "").trim();
  const lines = s.split(/\n+/).filter((l) => l.trim());
  if (!lines.length || lines.length > 2 || /https?:|^\s*(#|- |\*|>)/m.test(s)) return undefined;
  const crown = /👑/u.test(s);
  const sex = /♂/.test(s) ? "male" : /♀/.test(s) ? "female" : undefined;
  s = s.replace(/[♂♀]|👑/gu, " ").replace(/^\s*\[\[([^\]|]+)[^\]]*\]\]/, "$1");
  const d = /\(\s*(?:c\.?\s*)?(\d{1,5}|\?)?\s*[-–—]\s*(?:c\.?\s*)?(\d{1,5}|\?)?\s*\)/.exec(s);
  if (d) s = s.slice(0, d.index) + " " + s.slice(d.index + d[0].length);
  const name = s.replace(/\s+/g, " ").trim();
  if (!name || name.length > 60 || name.split(" ").length > 6 || (/[.!?:]$/.test(name) && !d && !sex)) return undefined;
  const year = (x?: string) => (x && x !== "?" ? x : undefined);
  return { name, sex, born: year(d?.[1]), died: year(d?.[2]), crown };
}

export const GROUP_ROLES = ["house", "event", "union", "skip"] as const;
export type GroupRole = (typeof GROUP_ROLES)[number];
export const CARD_ROLES = ["person", "faction", "skip"] as const;
export type CardRole = (typeof CARD_ROLES)[number];

export interface CanvasOptions {
  groups?: Record<string, GroupRole>;
  cards?: Record<string, CardRole>;
  /** The kind of each edge label ("" to leave those edges out). Keys as in `CanvasPlan.labels`. */
  labels?: Record<string, string>;
  /** The colour of union nodes that are affairs. */
  affair?: string;
  /** A subfolder of People, Factions, Relations and History. */
  folder?: string;
  tag?: string;
  /** Also make a board of what was imported (needs a tag). */
  board?: string;
}

export interface PlannedNote { path: VaultPath; title: string; type: string; creates: boolean; /** What it is given, in words. */ gains: string[] }
export interface PlannedRelation { text: string; kind: string; exists: boolean }

export interface CanvasPlan {
  notes: PlannedNote[];
  /** Existing notes the canvas agrees with: nothing to write. */
  unchanged: number;
  relations: PlannedRelation[];
  skipped: { text: string; why: string }[];
  warnings: string[];
  mutations: Mutation[];
  groups: { id: string; label: string; role: GroupRole; people: number }[];
  cards: { id: string; title: string; role: CardRole; type: string; exists: boolean }[];
  labels: { key: string; label: string; count: number; kind: string }[];
  counts: { people: number; factions: number; unions: number; placeholders: number; events: number };
}

/** Everyday words for the built-in kinds. `-` in front: read from the other end ("child" is parent, reversed). */
const WORDS: Record<string, string> = {
  allies: "ally", alliance: "ally", allied: "ally", friends: "ally", friend: "ally",
  rivals: "rival", rivalry: "rival", enemies: "enemy", war: "enemy", "at war": "enemy", hostile: "enemy",
  married: "spouse", marriage: "spouse", husband: "spouse", wife: "spouse", engaged: "betrothed", affair: "lover", lovers: "lover",
  father: "parent", mother: "parent", parents: "parent", child: "-parent", children: "parent", son: "-parent", daughter: "-parent",
  vassals: "-vassal", liege: "-vassal", overlord: "-vassal", member: "member", leader: "leads", head: "leads", ruler: "leads", trade: "trade", trading: "trade",
};
const FACTION = /^(?:the\s+)?(?:house|clan|guild|order|kingdom|empire|duchy|church|company|league|dynasty|family|cult|tribe)\b/i;
const SECRET = /^(?:in reality|in truth|actually|secretly|unknown to|the truth|gm\b)/i;
const LINK = /\[\[([^\]|#^]+)/;
const NO_LABEL = "(no label)";

const isPersonNote = (v: Vault, n: NoteRecord) => v.schemas.isA(n.type, "character");
const clean = (s: string) => s.replace(/[\\/:*?"<>|#^[\]]/g, "").replace(/\s+/g, " ").trim();
const plain = (s: string) => s.replace(/\*\*|__|^#+\s*/gm, "").trim();
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);

/** "Rivals - Ideals, History" → rivals, with reasons. */
function readLabel(label: string | undefined): { key: string; reasons: string[] } {
  if (!label) return { key: NO_LABEL, reasons: [] };
  const m = /^(.*?)(?:\s+[-–—]\s+|:\s*)(.+)$/.exec(label);
  return { key: (m ? m[1] : label).trim().toLowerCase(), reasons: m ? m[2].split(/[,;]/).map((x) => x.trim().toLowerCase()).filter(Boolean) : [] };
}

interface Draft { path: VaultPath; title: string; type: string; note?: NoteRecord; props: Record<string, unknown>; changed: Set<string>; gains: string[]; body: string }
interface Union { id: string; affair: boolean; partners: string[]; kids: { id: string; order?: number }[]; title?: string; body?: string }

export function planCanvas(vault: Vault, canvas: Canvas, name: string, o: CanvasOptions = {}): CanvasPlan {
  const plan: CanvasPlan = { notes: [], unchanged: 0, relations: [], skipped: [], warnings: [], mutations: [], groups: [], cards: [], labels: [], counts: { people: 0, factions: 0, unions: 0, placeholders: 0, events: 0 } };
  const node = new Map(canvas.nodes.map((n) => [n.id, n]));
  const groups = canvas.nodes.filter((n) => n.type === "group");
  const touching = new Map<string, CanvasEdge[]>();
  for (const e of canvas.edges) for (const id of [e.fromNode, e.toNode]) (touching.get(id) ?? touching.set(id, []).get(id)!).push(e);
  const area = (n: CanvasNode) => n.width * n.height;
  const inside = (n: CanvasNode, g: CanvasNode) => { const x = n.x + n.width / 2, y = n.y + n.height / 2; return x >= g.x && x <= g.x + g.width && y >= g.y && y <= g.y + g.height; };
  const folder = (base: string, sub?: string) => [base, clean(o.folder ?? ""), sub].filter(Boolean).join("/");
  const affairColor = o.affair ?? "2";

  // ---------------- what each node is
  const text = (n: CanvasNode) => (n.type === "text" ? (n.text ?? "").trim() : "");
  const isDot = (n: CanvasNode) => n.type === "text" && !text(n) && Math.max(n.width, n.height) <= 120 && Math.max(n.width, n.height) <= 1.6 * Math.min(n.width, n.height) && touching.has(n.id);
  const unions = new Map<string, Union>();
  for (const n of canvas.nodes) if (isDot(n)) unions.set(n.id, { id: n.id, affair: n.color === affairColor, partners: [], kids: [] });
  // text joined to a group, or prose joined to a card, describes it
  const describes = new Map<string, string>();
  for (const e of canvas.edges) for (const [a, b] of [[e.fromNode, e.toNode], [e.toNode, e.fromNode]]) {
    const n = node.get(b)!, of = node.get(a)!;
    if (n.type !== "text" || !text(n) || describes.has(b) || unions.has(a)) continue;
    const prose = !parsePersonCard(text(n)) && !FACTION.test(plain(text(n)));
    if (of.type === "group" || (prose && !e.label && of.type === "text" && text(of) && (parsePersonCard(text(of)) || FACTION.test(plain(text(of)))))) describes.set(b, a);
  }
  const story = (id: string) => [...describes].filter(([, of]) => of === id).map(([t]) => text(node.get(t)!)).join("\n\n");

  type Card = { id: string; role: "person" | "faction" | "blank" | "note"; title: string; person?: PersonCard; draft?: Draft };
  const cards = new Map<string, Card>();
  for (const n of canvas.nodes) {
    if (n.type === "group" || unions.has(n.id) || describes.has(n.id)) continue;
    if (n.type === "file") {
      const p = n.file && /\.md$/i.test(n.file) ? vault.resolve(n.file.replace(/\.md$/i, "")) : undefined;
      if (p) cards.set(n.id, { id: n.id, role: "note", title: vault.get(p)!.title });
      else plan.skipped.push({ text: n.file ?? "a file", why: /\.md$/i.test(n.file ?? "") ? "the note isn't in this vault" : "not a note" });
      continue;
    }
    const t = text(n);
    if (n.type !== "text" || /^https?:\S+$/.test(t)) { plan.skipped.push({ text: n.url ?? t ?? n.type, why: "a web link" }); continue; }
    if (!t) {
      if (touching.has(n.id)) cards.set(n.id, { id: n.id, role: "blank", title: "" });
      else plan.skipped.push({ text: "An empty card", why: "nothing is linked to it" });
      continue;
    }
    const first = plain(t.split("\n")[0]), person = parsePersonCard(t);
    const guess: CardRole = FACTION.test(first) ? "faction" : person ? "person" : "skip";
    const role = o.cards?.[n.id] ?? guess;
    const title = clean(role === "person" ? person?.name ?? first : first).slice(0, 80);
    if (role !== "skip" && title) cards.set(n.id, { id: n.id, role, title, person: person ?? (role === "person" ? { name: title, crown: false } : undefined) });
    else plan.skipped.push({ text: first.slice(0, 80), why: o.cards?.[n.id] ? "left out" : "text that isn't linked to anything" });
    plan.cards.push({ id: n.id, title: title || first, role, type: "", exists: false });
  }

  // ---------------- edges: unions, then relations by label
  const links: { from: string; to: string; key: string; reasons: string[]; order?: number; color?: string }[] = [];
  for (const e of canvas.edges) {
    const order = e.label && /^\d{1,2}[.)]?$/.test(e.label) ? parseInt(e.label, 10) : undefined;
    const a = unions.get(e.fromNode), b = unions.get(e.toNode);
    if (a && b) { plan.skipped.push({ text: "A line between two unions", why: "a union links people" }); continue; }
    const u = a ?? b, other = a ? e.toNode : e.fromNode;
    if (u) {
      if (!cards.has(other)) continue;
      if (a || order !== undefined) u.kids.push({ id: other, order }); else if (!u.partners.includes(other)) u.partners.push(other);
      continue;
    }
    if (describes.get(e.toNode) === e.fromNode || describes.get(e.fromNode) === e.toNode || !cards.has(e.fromNode) || !cards.has(e.toNode)) continue;
    links.push({ from: e.fromNode, to: e.toNode, order, color: e.color, ...(order !== undefined ? { key: "", reasons: [] } : readLabel(e.label)) });
  }
  for (const u of unions.values()) u.kids.sort((a, b) => (a.order ?? 99) - (b.order ?? 99));

  // ---------------- names for blank cards. One that is both a child and a parent needs a note
  const asPartner = (id: string) => [...unions.values()].filter((u) => u.partners.includes(id)), asChild = (id: string) => [...unions.values()].filter((u) => u.kids.some((k) => k.id === id));
  const titleOf = (id: string) => cards.get(id)?.title ?? "";
  const blanks = [...cards.values()].filter((c) => c.role === "blank");
  const needsNote = new Set<string>();
  for (const pass of [0, 1]) for (const c of blanks) {
    if (c.title) continue;
    const born = asChild(c.id), wed = asPartner(c.id), tied = links.some((l) => l.from === c.id || l.to === c.id);
    if (!((born.length && wed.length) || wed.length > 1 || born.length > 1 || tied)) continue;
    const sibling = born.flatMap((u) => u.kids).map((k) => titleOf(k.id)).find(Boolean), parents = born.flatMap((u) => u.partners).map(titleOf).filter(Boolean), partner = wed.flatMap((u) => u.partners).map(titleOf).find(Boolean);
    if (!sibling && !parents.length && !partner && !pass) continue;
    c.title = sibling ? `Sibling of ${sibling}` : parents.length ? `Child of ${parents.join(" and ")}` : partner ? `Spouse of ${partner}` : "Unnamed person";
    needsNote.add(c.id);
  }
  for (const u of unions.values()) {
    for (const id of u.partners) {
      const c = cards.get(id)!;
      if (c.role !== "blank" || c.title) continue;
      const named = u.partners.map(titleOf).find(Boolean);
      c.title = named ? `Unnamed ${u.affair ? "lover" : "spouse"} of ${named}` : "Unnamed parent";
    }
    u.kids.forEach((k, i) => { const c = cards.get(k.id)!; if (c.role === "blank" && !c.title) c.title = `Child ${i + 1}`; });
  }
  const isPlain = (id: string) => cards.get(id)!.role === "blank" && !needsNote.has(id);

  // ---------------- people who share a name are told apart by their parents, then by their dates
  const byTitle = new Map<string, Card[]>();
  for (const c of cards.values()) if (!isPlain(c.id) && c.role !== "note") (byTitle.get(c.title.toLowerCase()) ?? byTitle.set(c.title.toLowerCase(), []).get(c.title.toLowerCase())!).push(c);
  for (const same of byTitle.values()) {
    if (same.length < 2 || same[0].role === "faction") continue;
    const used = new Set<string>();
    same.forEach((c, i) => {
      const parents = asChild(c.id)[0]?.partners.map(titleOf).filter(Boolean).map((t) => t.split(" ")[0]) ?? [];
      const base = c.title;
      let t = parents.length ? `${base} (child of ${parents.join(" and ")})` : c.person?.born ? `${base} (${c.person.born})` : base;
      if (used.has(t)) t = `${base} (${i + 1})`;
      used.add(t); c.title = t;
    });
    plan.warnings.push(`${same.length} cards are called "${same[0].person?.name ?? same[0].title}". They become separate notes: ${[...used].join(", ")}.`);
  }

  // ---------------- drafts of notes
  const drafts = new Map<VaultPath, Draft>();
  const draft = (title: string, type: string, dir: string): Draft => {
    const isType = (n: NoteRecord) => vault.schemas.isA(n.type, type) || n.type === type;
    let t = title;
    let hit = vault.resolveLoose(t), n = hit ? vault.get(hit) : undefined;
    if (n && !isType(n)) {
      plan.warnings.push(`There is already a ${n.type} called "${t}", so the ${type} becomes "${t} (${type})".`);
      t = `${t} (${type})`; hit = vault.resolveLoose(t); n = hit ? vault.get(hit) : undefined;
    }
    const path = n?.path ?? `${dir}/${t}.md`;
    let d = drafts.get(path);
    if (!d) {
      d = { path, title: n?.title ?? t, type: n?.type ?? type, note: n, props: {}, changed: new Set(), gains: [], body: "" };
      drafts.set(path, d);
      if (!n) { d.props.type = type; if (o.tag) d.props.tags = [o.tag.replace(/^#/, "")]; }
    }
    return d;
  };
  const linkTo = (d: Draft) => `[[${!d.note || vault.resolve(d.title) === d.path ? d.title : d.path.replace(/\.md$/i, "")}]]`;
  const same = (a: unknown, b: unknown) => {
    const la = typeof a === "string" ? LINK.exec(a)?.[1].trim() : undefined, lb = typeof b === "string" ? LINK.exec(b)?.[1].trim() : undefined;
    if (la && lb) return la.toLowerCase() === lb.toLowerCase() || (!!vault.resolve(la) && vault.resolve(la) === vault.resolve(lb));
    return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  };
  const show = (v: unknown) => asList(v).map((x) => String(x).replace(/\[\[|\]\]/g, "")).join(", ");
  /** Give a note a value it lacks. One that says something else keeps it, and the difference is reported. */
  const give = (d: Draft, key: string, value: unknown) => {
    const dated = d.note && Object.keys(d.note.data).some((k) => k.startsWith(key + "@"));
    const cur = key in d.props ? d.props[key] : d.note?.data[key];
    if (Array.isArray(value)) {
      const have = asList(cur), add = value.filter((v) => !have.some((x) => same(x, v)));
      if (!add.length) return;
      if (dated) { plan.warnings.push(`${d.title}'s ${key} changes over time in its note. Not added: ${show(add)}.`); return; }
      d.props[key] = [...have, ...add]; d.changed.add(key); d.gains.push(`${key}: ${show(add)}`);
      return;
    }
    if (dated) return;
    if (cur !== undefined && cur !== null && cur !== "") {
      if (!same(Array.isArray(cur) ? cur[0] : cur, value)) plan.warnings.push(`${d.title}: the canvas says ${key} ${show(value)}, the note says ${show(cur)}. The note is kept.`);
      return;
    }
    d.props[key] = value; d.changed.add(key); d.gains.push(`${key}: ${show(value)}`);
  };
  const fieldOf = (type: string, kind: string) => vault.schemas.resolve(type)?.fields.find((f) => (f.type === "link" || f.type === "links") && f.kind === kind && !f.claims);

  // ---------------- groups
  const members = (g: CanvasNode) => [...cards.values()].filter((c) => (c.role === "person" || c.role === "note" || needsNote.has(c.id)) && inside(node.get(c.id)!, g));
  const houseOf = new Map<string, Draft>();
  const houses: { g: CanvasNode; d: Draft }[] = [];
  const stories: CanvasNode[] = [];
  for (const g of [...groups].sort((a, b) => area(b) - area(a))) {
    const label = clean(g.label ?? ""), who = members(g);
    const dots = [...unions.values()].filter((u) => inside(node.get(u.id)!, g));
    const guess: GroupRole = !label ? "skip" : /family tree\s*$/i.test(label) || FACTION.test(label) ? "house" : /\b(union|marriage|wedding|betrothal)\b/i.test(label) && dots.length ? "union" : who.length ? "event" : "skip";
    const role = o.groups?.[g.id] ?? guess;
    plan.groups.push({ id: g.id, label: label || "(no name)", role, people: who.length });
    if (role === "skip" || !label) continue;
    if (role === "house") {
      const about = story(g.id), title = label.replace(/\s*[-–—:]?\s*family tree\s*$/i, "").trim() || label;
      if (!who.length && !about) { plan.skipped.push({ text: label, why: "an empty group" }); continue; }
      const d = draft(title, "faction", folder("Factions"));
      if (about) d.body ||= withoutTitle(about, title);
      houses.push({ g, d });
    } else if (role === "union") {
      if (dots.length !== 1) { plan.warnings.push(`"${label}" has ${dots.length} unions in it, so its text can't be given to one. Left out.`); continue; }
      dots[0].title = label; dots[0].body = withoutTitle(story(g.id), label);
    } else stories.push(g);
  }
  for (const c of cards.values()) {
    const h = houses.filter((x) => inside(node.get(c.id)!, x.g)).at(-1);   // the smallest one it is in
    if (h) houseOf.set(c.id, h.d);
  }

  // ---------------- people and factions
  for (const c of cards.values()) {
    if (isPlain(c.id)) { plan.counts.placeholders++; continue; }
    if (c.role === "note") { const n = vault.get(vault.resolve(node.get(c.id)!.file!.replace(/\.md$/i, ""))!)!; c.draft = drafts.get(n.path) ?? { path: n.path, title: n.title, type: n.type, note: n, props: {}, changed: new Set(), gains: [], body: "" }; drafts.set(n.path, c.draft); continue; }
    if (c.role === "faction") {
      const d = c.draft = draft(c.title, "faction", folder("Factions"));
      plan.counts.factions++;
      const s = readSections(text(node.get(c.id)!));
      for (const [k, v] of Object.entries(s.lists)) give(d, k, v);
      if (s.rest) d.body ||= s.rest;
      if (story(c.id)) d.body = [d.body, story(c.id)].filter(Boolean).join("\n\n");
      continue;
    }
    const h = houseOf.get(c.id);
    const d = c.draft = draft(c.title, "character", folder("People", h && clean(h.title)));
    plan.counts.people++;
    if (c.person?.sex) give(d, "sex", c.person.sex);
    if (c.person?.born) give(d, "fc-date", c.person.born);
    if (c.person?.died) give(d, "fc-end", c.person.died);
    const member = fieldOf(d.type, "member")?.name;
    if (h && member) give(d, member, linkTo(h));
    if (story(c.id)) d.body = secrets(story(c.id));
  }
  for (const c of plan.cards) { const d = cards.get(c.id)?.draft; if (d) { c.title = d.title; c.type = d.type; c.exists = !!d.note; } }

  // ---------------- relations
  const graph = vault.relationGraph(null);
  const related = (a: Draft, b: Draft, kind: string) => !!a.note && !!b.note && graph.of(a.path).some((v) => v.other.path === b.path && v.rel.kind === kind && !v.rel.derived && (v.rel.symmetric || v.outgoing));
  const ref = (id: string) => (isPlain(id) ? titleOf(id) : linkTo(cards.get(id)!.draft!));
  const said = new Set<string>();
  const say = (kind: string, words: string, a: string, b: string, exists: boolean) => { const t = `${a} ${words} ${b}`; if (!said.has(t)) { said.add(t); plan.relations.push({ text: t, kind, exists }); } };
  const relNotes = [...vault.notes.values()].filter((n) => vault.schemas.isA(n.type, "relationship"));
  const relate = (a: Draft, b: Draft, kindId: string, reasons: string[] = []) => {
    const k = vault.relations.kinds.get(kindId)!;
    const exists = related(a, b, k.id);
    say(k.id, k.label, a.title, b.title, exists);
    if (exists) return;
    const fits = (type: string, key: { target?: string[] }) => !key.target?.length || key.target.some((t) => vault.schemas.isA(type, t));
    const own = vault.schemas.resolve(a.type)?.fields.find((f) => (f.type === "link" || f.type === "links") && f.kind === k.id && !f.claims && (k.symmetric || !f.inverse) && fits(b.type, f));
    const back = vault.schemas.resolve(b.type)?.fields.find((f) => (f.type === "link" || f.type === "links") && f.kind === k.id && !f.claims && (k.symmetric || f.inverse) && fits(a.type, f));
    for (const [d, f, other] of [[a, own, b], [b, back, a]] as const) {
      if (!f || reasons.length) continue;
      const cur = f.name in d.props ? d.props[f.name] : d.note?.data[f.name];
      if (d.note && Object.keys(d.note.data).some((x) => x.startsWith(f.name + "@"))) continue;
      if (f.type === "link" && cur) continue;
      give(d, f.name, f.type === "links" ? [linkTo(other)] : linkTo(other));
      return;
    }
    const type = [...vault.relations.noteKinds].find(([t, x]) => x === k.id && vault.schemas.has(t))?.[0] ?? "relationship";
    const word = k.unionKind ?? (type === "relationship" ? k.id : type);
    const d = draft(clean(`${a.title} - ${b.title} ${word.charAt(0).toUpperCase()}${word.slice(1)}`), type, folder("Relations"));
    if (vault.relations.noteKinds.get(type) !== k.id) give(d, "kind", k.id);
    if (k.symmetric) give(d, k.layout === "union" ? "partners" : "between", [linkTo(a), linkTo(b)]);
    else { give(d, "from", linkTo(a)); give(d, "to", linkTo(b)); }
    if (reasons.length) give(d, "reasons", reasons);
  };

  for (const u of unions.values()) {
    if (!u.partners.length && !u.kids.length) continue;
    const kind = u.affair ? "lover" : "spouse", words = vault.relations.kinds.get(kind)?.label ?? kind;
    if (!u.partners.length) { plan.warnings.push(`A union has no partners: ${u.kids.map((k) => titleOf(k.id)).join(", ")} have no parents in the canvas.`); continue; }
    plan.counts.unions++;
    const named = u.partners.filter((id) => !isPlain(id)), blank = u.partners.length > named.length, blankKids = u.kids.some((k) => isPlain(k.id));
    // a blank partner has no note to hold the relation, and a text needs somewhere to live
    if (blank || blankKids || u.partners.length > 2 || (u.title && u.partners.length > 1)) {
      const refs = u.partners.map(ref);
      const old = relNotes.find((n) => ["partners", "between", "members"].some((key) => { const v = asList(n.data[key]); return v.length === refs.length && refs.every((r) => v.some((x) => same(x, r))); }));
      const title = u.title ?? (named.length === 1 ? `${u.affair ? "Affair" : "Marriage"} of ${titleOf(named[0])}` : `${u.partners.map(titleOf).join(" - ")} ${u.affair ? "Affair" : "Marriage"}`);
      const d = old ? drafts.get(old.path) ?? drafts.set(old.path, { path: old.path, title: old.title, type: old.type, note: old, props: {}, changed: new Set(), gains: [], body: "" }).get(old.path)! : draft(clean(title), "union", folder("Relations", "Families"));
      give(d, "partners", refs);
      if (u.affair) give(d, "kind", "affair");
      const kids = u.kids.filter((k) => blank || isPlain(k.id)).map((k) => ref(k.id));
      if (kids.length) give(d, "children", kids);
      if (u.body) d.body ||= secrets(u.body);
      for (let i = 0; i < u.partners.length; i++) for (let j = i + 1; j < u.partners.length; j++) say(kind, words, titleOf(u.partners[i]), titleOf(u.partners[j]), !!old);
      if (kids.length) for (const k of u.kids) if (blank || isPlain(k.id)) for (const p of u.partners) say("parent", "parent of", titleOf(p), titleOf(k.id), !!old && !d.changed.has("children"));
    } else if (u.partners.length === 2) relate(cards.get(u.partners[0])!.draft!, cards.get(u.partners[1])!.draft!, kind);
    if (blank) { order(u); continue; }
    for (const k of u.kids) if (!isPlain(k.id)) childOf(k.id, u.partners);
    order(u);
  }
  function childOf(kid: string, partners: string[]) {
    const c = cards.get(kid)!.draft!;
    for (const p of partners) relate(cards.get(p)!.draft!, c, "parent");
  }
  /** The canvas numbers children; the dates usually say the same. Written only where they don't. */
  function order(u: Union) {
    const kids = u.kids.filter((k) => k.order !== undefined);
    const born = (id: string) => { const d = isPlain(id) ? undefined : cards.get(id)!.draft!; const b = d && (d.props["fc-date"] ?? d.note?.data["fc-date"]); return b === undefined || b === "" ? undefined : Number(String(b).split("-")[0]); };
    const clear = kids.every((k, i) => { const a = born(k.id), z = i ? born(kids[i - 1].id) : -Infinity; return a !== undefined && z !== undefined && a > z; });
    if (clear || kids.length < 2) return;
    for (const k of kids) if (!isPlain(k.id)) give(cards.get(k.id)!.draft!, "birth-order", k.order);
  }

  // labelled lines
  const labels = new Map<string, { label: string; count: number; kind: string }>();
  const missed = new Map<string, number>();
  for (const l of links) {
    const a = cards.get(l.from)!, b = cards.get(l.to)!;
    if (l.order !== undefined) { relate(a.draft!, b.draft!, "parent"); if (!b.draft!.note && !b.draft!.props["fc-date"]) give(b.draft!, "birth-order", l.order); continue; }
    const found = findKind(vault.relations, l.key), word = WORDS[l.key] ?? WORDS[l.key.split(" ")[0]];
    const back = found && !found.symmetric && found.inverse?.toLowerCase() === l.key;
    const byColor = l.key === NO_LABEL && a.role === "faction" && b.role === "faction" ? (l.color === "4" ? "ally" : l.color === "1" ? "rival" : undefined) : undefined;
    const guess = found && !found.derived ? (back ? "-" : "") + found.id : word ?? byColor ?? (l.key === NO_LABEL ? "" : "related");
    const pick = o.labels?.[l.key] ?? guess;
    const e = labels.get(l.key) ?? { label: l.key, count: 0, kind: pick };
    e.count++; labels.set(l.key, e);
    const id = pick.replace(/^-/, "");
    if (!id || !vault.relations.kinds.has(id)) { missed.set(l.key, (missed.get(l.key) ?? 0) + 1); continue; }
    if (pick.startsWith("-")) relate(b.draft!, a.draft!, id, l.reasons); else relate(a.draft!, b.draft!, id, l.reasons);
  }
  plan.labels = [...labels].map(([key, v]) => ({ key, ...v }));
  for (const [key, count] of missed) plan.skipped.push({ text: `${count} line${count > 1 ? "s" : ""} marked ${key === NO_LABEL ? key : `"${key}"`}`, why: "no kind of relation chosen" });

  // stories
  for (const g of stories) {
    const about = story(g.id), who = members(g);
    const year = /\b(?:of|in)\s+(\d{3,5})\b/.exec(plain(about.split("\n")[0] ?? "") + " " + (g.label ?? ""))?.[1];
    const d = draft(clean(g.label!), "event", folder("History"));
    plan.counts.events++;
    if (year) give(d, "fc-date", year);
    if (who.length) give(d, "participants", who.map((c) => linkTo(c.draft!)));
    if (about) d.body ||= secrets(withoutTitle(about, clean(g.label!)));
  }

  // heads of houses: one is the leader. Several followed each other, and only the author knows when
  for (const h of houses) {
    const heads = [...cards.values()].filter((c) => c.person?.crown && houseOf.get(c.id) === h.d), key = fieldOf(h.d.type, "leads")?.name;
    if (heads.length === 1 && key) give(h.d, key, linkTo(heads[0].draft!));
    const known = h.d.note && key && Object.keys(h.d.note.data).some((k) => k.startsWith(key));
    if (heads.length > 1 && !known) plan.warnings.push(`${h.d.title} has ${heads.length} heads marked 👑 (${heads.map((c) => c.title).join(", ")}). The canvas doesn't say when each took over, so none is written: add ${key ?? "leader"}@year for each.`);
  }
  // red means dead: worth saying only where no date does
  const people = [...cards.values()].filter((c) => c.role === "person" && !(c.draft!.props["fc-end"] ?? c.draft!.note?.data["fc-end"]));
  const reds = people.filter((c) => node.get(c.id)!.color === "1"), greens = [...cards.values()].filter((c) => c.role === "person" && node.get(c.id)!.color === "4");
  if (reds.length && greens.length) plan.warnings.push(`${reds.length} ${reds.length > 1 ? "people are" : "person is"} red (dead) in the canvas but ${reds.length > 1 ? "have" : "has"} no year of death: ${reds.slice(0, 6).map((c) => c.title).join(", ")}${reds.length > 6 ? ` and ${reds.length - 6} more` : ""}. Add fc-end when you know it.`);

  // ---------------- the writes
  const taken = new Set([...vault.notes.keys()].map((p) => p.toLowerCase()));
  for (const d of drafts.values()) {
    if (d.note) {
      if (!d.changed.size) { plan.unchanged++; continue; }
      for (const key of d.changed) plan.mutations.push({ kind: "setProperty", path: d.path, key, value: d.props[key] });
    } else {
      if (taken.has(d.path.toLowerCase())) { plan.warnings.push(`${d.path} already exists: left out.`); continue; }
      plan.mutations.push({ kind: "create", path: d.path, text: newNoteText(d.props, d.body ? `# ${d.title}\n\n${d.body}\n` : `# ${d.title}\n`) });
      if (d.body) d.gains.push("text");
    }
    plan.notes.push({ path: d.path, title: d.title, type: d.type, creates: !d.note, gains: d.gains });
  }
  if (o.board && o.tag && plan.mutations.length) {
    const title = clean(o.board), path = `Boards/${title}.md`;
    if (vault.get(path)) plan.warnings.push(`There is already a board called "${title}": it is kept as it is.`);
    else {
      const tree = plan.counts.unions > 0;
      // a canvas shows one moment: when its last birth or death had happened
      const latest = Math.max(0, ...[...cards.values()].flatMap((c) => [Number(c.person?.born ?? 0), Number(c.person?.died ?? 0)]));
      plan.mutations.push({ kind: "create", path, text: newNoteText({ type: "board", scope: `${tree ? "type = character and " : "type = faction and "}tag:${o.tag.replace(/^#/, "")}`, ...(tree ? { kinds: ["parent", "spouse", "lover", "betrothed"], layout: "family", past: true, ...(latest ? { time: String(latest) } : {}) } : {}) }, `# ${title}\n\nImported from the canvas ${name}.\n`) });
      plan.notes.push({ path, title, type: "board", creates: true, gains: [] });
    }
  }
  const missing = ["character", "faction", "union", "event"].filter((t) => !vault.schemas.has(t) && [...drafts.values()].some((d) => d.type === t));
  if (missing.length) plan.warnings.push(`This world has no type ${missing.join(", ")}: some relations won't be recognised until it does.`);
  return plan;
}

/** A description often starts with its group's name: that is the note's title already. */
function withoutTitle(body: string, title: string): string {
  const lines = body.split("\n"), first = plain(lines[0] ?? "").toLowerCase();
  const bold = /^(\*\*|__|#)/.test(lines[0]?.trim() ?? "");
  return (first === title.toLowerCase() || (bold && lines.length > 1) ? lines.slice(1).join("\n") : body).trim();
}

/** "In reality, …" is for the GM: such a paragraph goes in a secret callout, which players never see. */
function secrets(body: string): string {
  return body.split(/\n{2,}/).map((p) => (SECRET.test(plain(p)) ? `> [!secret] GM only\n${p.split("\n").map((l) => `> ${l}`).join("\n")}` : p)).join("\n\n");
}

/** A card's "**Ideals:**" lists of short items become properties (`ideals`); everything else stays text. */
function readSections(t: string): { lists: Record<string, string[]>; rest: string } {
  const lists: Record<string, string[]> = {}, rest: string[] = [];
  let head: string | null = null, items: string[] = [], raw: string[] = [];
  const flush = () => {
    const key = head ? plain(head).replace(/:$/, "").toLowerCase().split(/\s*(?:&|and|,)\s*/)[0].trim().replace(/[^\p{L}\p{N}]+/gu, "-") : "";
    if (key && items.length && items.length === raw.filter((l) => l.trim()).length && items.every((i) => i.length <= 40 && !i.includes("[[")) && !(key in lists)) lists[key] = items;
    else if (head || raw.some((l) => l.trim())) rest.push([...(head ? [head] : []), ...raw].join("\n").trim());
    head = null; items = []; raw = [];
  };
  for (const line of t.split("\n").slice(1)) {
    if (/^\s*(\*\*[^*]+\*\*:?|#+\s+.+)\s*$/.test(line)) { flush(); head = line.trim(); continue; }
    raw.push(line);
    const m = /^\s*[-*]\s+(.+)$/.exec(line);
    if (m) items.push(plain(m[1]));
  }
  flush();
  return { lists, rest: rest.filter(Boolean).join("\n\n") };
}
