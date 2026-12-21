/**
 * Link help for the Text view (TEXT-EDITOR.md §6): ranked completions for `[[`, the shortest link
 * text for a note, a note's headings and block ids, and link health (missing, ambiguous, a missing
 * heading, and links from player-visible notes to GM-only ones).
 */
import { splitNote } from "./frontmatter.ts";
import { fuzzyScore } from "./search.ts";
import type { NoteRecord, VaultPath } from "./types.ts";
import type { Cursor } from "./time.ts";
import type { Vault } from "./vault.ts";

export interface Heading { level: number; text: string; line: number }

/** Lines of a body outside fenced code, with their 1-based numbers. */
function* proseLines(body: string): Generator<[string, number]> {
  let fence: string | null = null;
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const f = /^\s*(`{3,}|~{3,})/.exec(ln);
    if (fence === null) { if (f) { fence = f[1]; continue; } yield [ln, i + 1]; continue; }
    if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !ln.trim().slice(f[1].length).trim()) fence = null;
  }
}

/** ATX headings outside code blocks, in order. */
export function headingsOf(body: string): Heading[] {
  const out: Heading[] = [];
  for (const [ln, line] of proseLines(body)) {
    const m = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(ln);
    if (m && m[2]) out.push({ level: m[1].length, text: m[2], line });
  }
  return out;
}

/** `^block-id` markers at line ends, outside code blocks. */
export function blockIdsOf(body: string): { id: string; line: number }[] {
  const out: { id: string; line: number }[] = [];
  for (const [ln, line] of proseLines(body)) {
    const m = /(?:^|\s)\^([\w-]+)\s*$/.exec(ln);
    if (m) out.push({ id: m[1], line });
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const bodyOf = (n: NoteRecord) => splitNote(n.text).body;

/** Does a note have this heading (or `^block id`)? */
export function hasAnchor(body: string, anchor: string): boolean {
  if (anchor.startsWith("^")) return blockIdsOf(body).some((b) => b.id.toLowerCase() === anchor.slice(1).toLowerCase());
  // [[Note#A#B]] names a heading under a heading: the last part must exist
  const last = norm(anchor.split("#").pop()!);
  return headingsOf(body).some((h) => norm(h.text) === last);
}

/**
 * The shortest link text that resolves to a note: its title, or as much of its folder path as
 * needed when another note shares the title (Obsidian's "shortest path when possible").
 */
export function linkTarget(vault: Vault, path: VaultPath): string {
  const parts = path.replace(/\.md$/i, "").split("/");
  for (let k = 1; k <= parts.length; k++) {
    const t = parts.slice(-k).join("/");
    if (vault.resolve(t) === path) return t;
  }
  return parts.join("/");
}

export interface LinkContext {
  /** The note being written in: it isn't offered, and the notes it links rank higher. */
  from?: VaultPath;
  /** The map space shown (the minimap's); defaults to the current note's space. */
  space?: string | null;
  /** Recently opened notes, newest first. */
  recent?: VaultPath[];
}
export interface LinkHit { note: NoteRecord; score: number; matched: string; viaAlias: boolean; target: string }

/**
 * Notes for `[[query`, best first: the quick switcher's fuzzy score on titles and aliases, nudged
 * up for notes the current note links (or is linked from), notes in the same map space, and
 * notes opened recently. Notes in the templates folder aren't offered.
 */
export function linkCompletions(vault: Vault, query: string, ctx: LinkContext = {}, limit = 40): LinkHit[] {
  const me = ctx.from ? vault.get(ctx.from) : undefined;
  const related = new Set<VaultPath>();
  if (me) {
    for (const l of me.links) { const p = vault.resolve(l.target); if (p) related.add(p); }
    for (const b of vault.backlinks(me.path)) related.add(b.path);
  }
  const space = ctx.space !== undefined ? ctx.space : me?.place?.space ?? null;
  const recent = ctx.recent ?? [];
  const tpl = vault.templatesFolder.replace(/\/+$/, "") + "/";
  const q = query.trim();
  const out: LinkHit[] = [];
  for (const n of vault.notes.values()) {
    if (n.path === ctx.from || n.path.startsWith(tpl)) continue;
    let best = q ? fuzzyScore(q, n.title) : 0, matched = n.title, viaAlias = false;
    if (q) for (const a of n.aliases) {
      const s = fuzzyScore(q, a) - 5;
      if (s > best) { best = s; matched = a; viaAlias = true; }
    }
    if (best < 0) continue;
    let score = best;
    if (related.has(n.path)) score += 60;
    if (space && n.place?.space === space) score += 30;
    const r = recent.indexOf(n.path);
    if (r >= 0) score += Math.max(0, 40 - r * 4);
    out.push({ note: n, score, matched, viaAlias, target: "" });
  }
  out.sort((a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title));
  return out.slice(0, limit).map((h) => ({ ...h, target: linkTarget(vault, h.note.path) }));
}

/** Tags used in the vault, most used first. */
export function vaultTags(vault: Vault): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const n of vault.notes.values()) for (const t of n.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export interface LinkSpan {
  /** The whole link, `[[` to `]]`, as offsets in the body. */
  from: number; to: number;
  target: string; heading?: string; display?: string;
  embed: boolean;
  /** Inside a `> [!secret]` callout. */
  secret: boolean;
}

/**
 * Wikilinks in a body with their offsets, skipping fenced code, inline code and %% comments %%
 * (which may span lines), as `bodyLinks` does.
 */
export function wikilinkSpans(body: string): LinkSpan[] {
  const out: LinkSpan[] = [];
  const text = body.replace(/\r/g, " ");
  let fence: string | null = null, comment = false, secret = false;
  let at = 0;
  for (const ln of text.split("\n")) {
    const start = at;
    at += ln.length + 1;
    const f = /^\s*(`{3,}|~{3,})/.exec(ln);
    if (fence !== null) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !ln.trim().slice(f[1].length).trim()) fence = null;
      continue;
    }
    if (f && !comment) { fence = f[1]; continue; }
    if (/^\s*>/.test(ln)) { if (/^\s*>\s*\[!secret\]/i.test(ln)) secret = true; }
    else secret = false;
    // blank out code and comments so links in them aren't seen
    let clean = "";
    for (let i = 0; i < ln.length; ) {
      if (comment) {
        const e = ln.indexOf("%%", i);
        if (e < 0) { clean += " ".repeat(ln.length - i); i = ln.length; break; }
        clean += " ".repeat(e + 2 - i); i = e + 2; comment = false; continue;
      }
      if (ln.startsWith("%%", i)) { clean += "  "; i += 2; comment = true; continue; }
      if (ln[i] === "`") {
        const e = ln.indexOf("`", i + 1);
        if (e < 0) { clean += ln.slice(i); break; }
        clean += " ".repeat(e + 1 - i); i = e + 1; continue;
      }
      clean += ln[i]; i++;
    }
    for (const m of clean.matchAll(/(!?)\[\[([^\]\n]+?)\]\]/g)) {
      let inner = m[2], display: string | undefined, heading: string | undefined;
      const bar = inner.indexOf("|");
      if (bar >= 0) { display = inner.slice(bar + 1).trim(); inner = inner.slice(0, bar); }
      const hash = inner.indexOf("#");
      if (hash >= 0) { heading = inner.slice(hash + 1).trim(); inner = inner.slice(0, hash); }
      out.push({ from: start + m.index!, to: start + m.index! + m[0].length, target: inner.trim(), heading, display, embed: m[1] === "!", secret });
    }
  }
  return out;
}

export type LinkIssueKind = "missing" | "ambiguous" | "anchor" | "leak";
export interface LinkIssue extends LinkSpan {
  kind: LinkIssueKind;
  /** The note it resolves to (ambiguous, anchor, leak). */
  path?: VaultPath;
  /** Notes sharing the title (ambiguous). */
  candidates?: VaultPath[];
}

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;

/**
 * What's wrong with the links in a body: a missing note, a title two notes share, a heading or
 * block the note doesn't have, and a link from a note players can see to a GM-only note (outside a
 * secret callout). `body` is the text being edited, which may be ahead of the saved note.
 */
export function linkIssues(vault: Vault, path: VaultPath, body: string): LinkIssue[] {
  const me = vault.get(path);
  const visible = !me || !vault.isSecret(me);
  const names = new Map<string, VaultPath[]>();
  for (const p of vault.notes.keys()) {
    const k = p.replace(/\.md$/i, "").split("/").pop()!.toLowerCase();
    names.set(k, [...(names.get(k) ?? []), p]);
  }
  const out: LinkIssue[] = [];
  for (const s of wikilinkSpans(body)) {
    if (!s.target) {
      if (s.heading && !hasAnchor(body, s.heading)) out.push({ ...s, kind: "anchor", path });
      continue;
    }
    if (s.embed) { const a = vault.resolveAsset(s.target); if (a && (IMAGE.test(a) || !/\.md$/i.test(a))) continue; }
    const p = vault.resolve(s.target);
    if (!p) { if (!vault.resolveAsset(s.target)) out.push({ ...s, kind: "missing" }); continue; }
    if (!s.target.includes("/")) {
      const c = names.get(s.target.replace(/\.md$/i, "").toLowerCase()) ?? [];
      if (c.length > 1) { out.push({ ...s, kind: "ambiguous", path: p, candidates: c }); continue; }
    }
    const n = vault.get(p)!;
    if (s.heading && !hasAnchor(p === path ? body : bodyOf(n), s.heading)) { out.push({ ...s, kind: "anchor", path: p }); continue; }
    if (visible && !s.secret && vault.isSecret(n)) out.push({ ...s, kind: "leak", path: p });
  }
  return out;
}

/** The first paragraphs of a note (or of one of its sections), for hover previews. */
export function excerptOf(body: string, anchor?: string, maxLines = 14): string {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  let start = 0;
  if (anchor && !anchor.startsWith("^")) {
    const h = headingsOf(body).find((x) => norm(x.text) === norm(anchor.split("#").pop()!));
    if (h) start = h.line - 1;
  } else if (anchor) {
    const b = blockIdsOf(body).find((x) => x.id.toLowerCase() === anchor.slice(1).toLowerCase());
    if (b) start = b.line - 1;
  }
  // skip a leading title heading that repeats the note's name
  let i = start;
  if (!anchor) while (i < lines.length && (!lines[i].trim() || /^#\s/.test(lines[i]))) i++;
  const out: string[] = [];
  let fence = false;
  for (; i < lines.length && out.length < maxLines; i++) {
    if (/^\s*(`{3,}|~{3,})/.test(lines[i])) fence = !fence;
    out.push(lines[i]);
  }
  if (fence) out.push("```");
  return out.join("\n").trim();
}

// ---------------------------------------------------------------- the minimap (TEXT-EDITOR.md §7)

/** Notes a body links to (not embeds, not itself), resolved, in order of first mention. */
export function mentionsOf(vault: Vault, path: VaultPath, body: string): VaultPath[] {
  const out: VaultPath[] = [];
  for (const s of wikilinkSpans(body)) {
    if (s.embed || !s.target) continue;
    const p = vault.resolve(s.target);
    if (p && p !== path && !out.includes(p)) out.push(p);
  }
  return out;
}

/** The link around an offset in a body (the cursor on `[[The Grey]]`), if any. */
export function linkAt(body: string, offset: number): LinkSpan | undefined {
  return wikilinkSpans(body).find((s) => s.from <= offset && offset <= s.to);
}

/** Is a note on this map: placed in its space, or drawn there as a shape at this time? */
export function onMap(vault: Vault, n: NoteRecord, space: string, cursor: Cursor): boolean {
  if (n.place?.space === space) return true;
  return vault.shapeAt(n, cursor)?.space === space;
}
