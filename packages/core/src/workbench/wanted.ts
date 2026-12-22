/** Notes that are linked but don't exist (WORKBENCH.md §5.1). */
import { splitNote } from "../frontmatter.ts";
import { linkTarget, wikilinkSpans } from "../linking.ts";
import { splitLink } from "../links.ts";
import type { Mutation } from "../mutations.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { applyChanges, lineOf, lineStarts, snippet } from "../writing.ts";
import { inWorkbench, linkKey } from "./settings.ts";
import { linkCounts } from "./unfinished.ts";

export interface WantedMention {
  path: VaultPath;
  /** The property the link is in, or its line in the body (1-based). */
  property?: string;
  line?: number;
  /** The line or value, as it reads. */
  text: string;
  /** Players don't see it: a GM-only note, callout or property. */
  secret: boolean;
}
export interface Wanted {
  /** What targets are grouped by (`linkKey`). */
  key: string;
  /** The target as most links write it. */
  target: string;
  /** Its name alone, without a folder. */
  name: string;
  mentions: WantedMention[];
  /** How many different notes link to it. */
  notes: number;
  /** A note that seems to be the one meant. */
  near?: VaultPath;
  /** A bare date: `1121 APC`. */
  date: boolean;
  /** Only GM-only text mentions it. */
  secretOnly: boolean;
}

const FILE = /\.(png|jpe?g|gif|webp|svg|bmp|avif|pdf|mp3|wav|ogg|m4a|mp4|webm|geojson|json|canvas|base|csv|excalidraw)$/i;
const DATE = /^\d{1,5}(?:\s*\p{Lu}{1,4})?$/u;
const LINK = /(!?)\[\[([^\]\n]+?)\]\]/g;
const baseKey = (k: string) => (k.includes("@") ? k.slice(0, k.indexOf("@")) : k);

/** Does this target lead nowhere, and could it be a note? */
function isWanted(vault: Vault, target: string): boolean {
  return !!target && !vault.resolve(target) && !vault.resolveAsset(target) && !FILE.test(target) && !vault.workbench.markers.text.includes(target);
}

export interface WantedOptions {
  /** Count only the mentions in these notes. */
  scope?: (n: NoteRecord) => boolean;
  /** List what `ignore-links` leaves out, instead of the rest. */
  notNeeded?: boolean;
}

/** Most noted first: by how many notes link, whether a property does, how many links, and how linked the linking notes are. */
export function wantedNotes(vault: Vault, opts: WantedOptions = {}): Wanted[] {
  const ignored = new Set(vault.workbench.ignoreLinks.map(linkKey));
  const groups = new Map<string, { spellings: Map<string, number>; mentions: WantedMention[] }>();
  for (const n of vault.notes.values()) {
    if (!inWorkbench(vault, n) || (opts.scope && !opts.scope(n))) continue;
    const missing = n.links.filter((l) => isWanted(vault, l.target) && ignored.has(linkKey(l.target)) === !!opts.notNeeded);
    if (!missing.length) continue;
    const hidden = vault.isSecret(n);
    const add = (target: string, m: WantedMention) => {
      const k = linkKey(target);
      const g = groups.get(k) ?? { spellings: new Map<string, number>(), mentions: [] };
      groups.set(k, g);
      g.spellings.set(target, (g.spellings.get(target) ?? 0) + 1);
      g.mentions.push(m);
    };
    for (const l of missing) {
      if (l.source === "body") continue;
      const property = l.source.slice("property:".length);
      const v = [n.data[property]].flat().find((x) => typeof x === "string" && [...x.matchAll(LINK)].some((m) => splitLink(m[2]).target === l.target));
      add(l.target, { path: n.path, property, text: String(v ?? ""), secret: hidden || vault.isSecretProperty(n, baseKey(property)) });
    }
    if (!missing.some((l) => l.source === "body")) continue;
    const body = splitNote(n.text).body, starts = lineStarts(body);
    const keys = new Set(missing.map((l) => l.target));
    for (const s of wikilinkSpans(body)) {
      if (!keys.has(s.target)) continue;
      const line = lineOf(starts, s.from);
      add(s.target, { path: n.path, line, text: snippet(body.slice(starts[line], starts[line + 1]).replace(/\r?\n$/, ""), s.from - starts[line]), secret: hidden || s.secret });
    }
  }
  if (!groups.size) return [];
  const names = nameIndex(vault), links = linkCounts(vault);
  const rank = new Map<string, number>();
  const out = [...groups].map(([key, g]): Wanted => {
    const target = [...g.spellings].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))[0][0];
    const name = target.replace(/\.md$/i, "").split("/").pop()!.trim();
    const from = new Set(g.mentions.map((m) => m.path));
    rank.set(key, [...from].reduce((k, p) => k + links(p), 0));
    return { key, target, name, mentions: g.mentions, notes: from.size, near: vault.resolveLoose(name) ?? (names.get(plainName(vault, name)) || undefined), date: DATE.test(name), secretOnly: g.mentions.every((m) => m.secret) };
  });
  const prop = (w: Wanted) => (w.mentions.some((m) => m.property) ? 1 : 0);
  return out.sort((a, b) => b.notes - a.notes || prop(b) - prop(a) || b.mentions.length - a.mentions.length || rank.get(b.key)! - rank.get(a.key)! || a.name.localeCompare(b.name));
}

/** A name for comparing: no case, no leading "The", none of the endings in `name-suffixes`. */
function plainName(vault: Vault, name: string): string {
  let s = linkKey(name).replace(/^the\s+/, "");
  for (const x of vault.workbench.nameSuffixes) if (s.endsWith(" " + x.toLowerCase())) s = s.slice(0, -x.length - 1);
  return s.trim();
}

/** Notes by plain name; "" where two share one, since neither is clearly the one meant. */
function nameIndex(vault: Vault): Map<string, VaultPath | ""> {
  const m = new Map<string, VaultPath | "">();
  for (const n of vault.notes.values()) {
    if (!inWorkbench(vault, n)) continue;
    const k = plainName(vault, n.title);
    if (k) m.set(k, m.has(k) ? "" : n.path);
  }
  return m;
}

// ---------------------------------------------------------------- pointing links at a note that exists

export interface RelinkPlan {
  mutations: Mutation[];
  /** Every line or value that changes, before and after. */
  lines: { path: VaultPath; property?: string; line?: number; before: string; after: string }[];
}

/**
 * Point every link to a wanted note at an existing one. The text shown stays the same; bars are
 * escaped in tables. Nothing but the links changes.
 */
export function relinkPlan(vault: Vault, key: string, to: VaultPath): RelinkPlan {
  const plan: RelinkPlan = { mutations: [], lines: [] };
  const title = linkTarget(vault, to);
  const hit = (target: string) => linkKey(target) === key && isWanted(vault, target);
  const write = (inner: string, embed: boolean, table: boolean) => {
    const l = splitLink(inner);
    const name = l.target.replace(/\.md$/i, "").split("/").pop()!.trim();
    const shown = l.display ?? (embed || name === title ? undefined : name);
    return `${embed ? "!" : ""}[[${title}${l.heading ? "#" + l.heading : ""}${shown ? (table ? "\\|" : "|") + shown : ""}]]`;
  };
  for (const n of vault.notes.values()) {
    if (!inWorkbench(vault, n) || !n.links.some((l) => hit(l.target))) continue;
    for (const [k, v] of Object.entries(n.data)) {
      const change = (x: unknown): unknown => (typeof x === "string" ? x.replace(LINK, (all, bang: string, inner: string) => (hit(splitLink(inner).target) ? write(inner, bang === "!", false) : all)) : x);
      const next = Array.isArray(v) ? v.map(change) : change(v);
      if (JSON.stringify(next) === JSON.stringify(v)) continue;
      plan.mutations.push({ kind: "setProperty", path: n.path, key: k, value: next });
      [v].flat().forEach((x, i) => { const y = [next].flat()[i]; if (x !== y) plan.lines.push({ path: n.path, property: k, before: String(x), after: String(y) }); });
    }
    const body = splitNote(n.text).body, starts = lineStarts(body);
    const changes = wikilinkSpans(body).filter((s) => hit(s.target)).map((s) => {
      const line = lineOf(starts, s.from), raw = body.slice(s.from, s.to);
      const table = raw.includes("\\|") || /^\s*(?:>\s*)*\|/.test(body.slice(starts[line], starts[line + 1]));
      return { from: s.from, to: s.to, line, insert: write(raw.replace(/^!?\[\[|\]\]$/g, ""), s.embed, table) };
    });
    if (!changes.length) continue;
    plan.mutations.push({ kind: "setBody", path: n.path, body: applyChanges(body, changes), baseBody: body });
    for (const line of new Set(changes.map((c) => c.line))) {
      const before = body.slice(starts[line], starts[line + 1]).replace(/\r?\n$/, "");
      const mine = changes.filter((c) => c.line === line).map((c) => ({ from: c.from - starts[line], to: c.to - starts[line], insert: c.insert }));
      plan.lines.push({ path: n.path, line, before: before.trim(), after: applyChanges(before, mine).trim() });
    }
  }
  return plan;
}
