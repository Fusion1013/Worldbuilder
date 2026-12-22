/** What one note says by itself (WORKBENCH.md §5.2): how much prose it has, and what marks it as unfinished. */
import { splitNote } from "../frontmatter.ts";
import { wordCount } from "../markdown.ts";
import type { NoteRecord } from "../types.ts";
import type { Vault } from "../vault.ts";
import type { WorkbenchSettings } from "./settings.ts";

export interface NoteFacts {
  /** Words of prose: the description and the body, without infoboxes, tables, headings, embeds, code, comments and placeholders. */
  words: number;
  /** Placeholders found, each once: "TBD", "placeholder.png", "?". */
  placeholders: string[];
  openTasks: number;
  /** Headings with nothing under them, not even a subheading with text. */
  emptyHeadings: string[];
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const QUOTE = /^\s*(?:>\s?)+/;

// The vault makes a new record whenever a note changes, so an entry can't go stale.
const cache = new WeakMap<WorkbenchSettings, WeakMap<NoteRecord, NoteFacts>>();

export function noteFacts(vault: Vault, n: NoteRecord): NoteFacts {
  let m = cache.get(vault.workbench);
  if (!m) cache.set(vault.workbench, (m = new WeakMap()));
  let f = m.get(n);
  if (!f) m.set(n, (f = readFacts(n, vault.workbench)));
  return f;
}

export function readFacts(n: NoteRecord, settings: WorkbenchSettings): NoteFacts {
  const { text, images } = settings.markers;
  const marks = text.length ? new RegExp(`(?<![\\p{L}\\p{N}_])(?:${[...text].sort((a, b) => b.length - a.length).map(esc).join("|")})(?![\\p{L}\\p{N}_])`, "gu") : null;
  const pics = new Set(images.map((x) => x.toLowerCase()));
  const found = new Set<string>();
  const picture = (ref: string) => { const f = ref.split(/[|#]/)[0].replace(/\\$/, "").trim().split("/").pop()!; if (pics.has(f.toLowerCase())) found.add(f); };
  /** Take placeholder words out of a piece of text, noting them. */
  const clean = (s: string) => (marks ? s.replace(marks, (w) => { found.add(w); return " "; }) : s);

  // comments may span lines; code goes line by line below
  const body = splitNote(n.text).body.replace(/\r\n?/g, "\n");
  const prose: string[] = [];
  const headings: { level: number; text: string; filled: boolean }[] = [];
  let openTasks = 0, fence: string | null = null, infobox = false, comment: string | null = null;
  for (const raw of body.split("\n")) {
    if (fence !== null) {
      const c = /^\s*(?:>\s?)*\s*(`{3,}|~{3,})\s*$/.exec(raw);
      if (c && c[1][0] === fence[0] && c[1].length >= fence.length) fence = null;
      continue;
    }
    // drop %% comments %% and <!-- comments -->
    let ln = "";
    for (let i = 0; i < raw.length; ) {
      if (comment) { const e = raw.indexOf(comment, i); if (e < 0) break; i = e + comment.length; comment = null; continue; }
      if (raw.startsWith("%%", i)) { comment = "%%"; i += 2; continue; }
      if (raw.startsWith("<!--", i)) { comment = "-->"; i += 4; continue; }
      ln += raw[i++];
    }
    const quoted = QUOTE.test(ln);
    const t = ln.replace(QUOTE, "").trim();
    const f = /^(`{3,}|~{3,})/.exec(t);
    if (f) { fence = f[1]; for (const h of headings) h.filled ||= isUnder(headings, h); continue; }
    if (!quoted) infobox = false;
    else if (/^\[!infobox/i.test(t)) { infobox = true; continue; }
    if (!t) continue;
    for (const m of t.matchAll(/!\[\[([^\]\n]+)\]\]|!\[[^\]\n]*\]\(([^)\n]+)\)/g)) picture(m[1] ?? m[2]);
    const h = /^(#{1,6})\s+(.*?)\s*#*$/.exec(t);
    if (h) {
      clean(h[2]);
      if (!quoted) headings.push({ level: h[1].length, text: h[2], filled: false });
      continue;
    }
    const table = t.startsWith("|");
    if (table && /(?:^|[^\\])\|\s*\?\s*(?=\|)/.test(t)) found.add("?");
    const rest = clean(t);
    if (infobox) continue;
    for (const x of headings) x.filled ||= isUnder(headings, x) && /[\p{L}\p{N}]|!\[/u.test(rest);
    if (table) continue;
    if (/^(?:[-*+]|\d+[.)])\s+\[ \](?:\s|$)/.test(t)) { openTasks++; continue; }
    prose.push(rest.replace(/!\[\[[^\]\n]*\]\]|!\[[^\]\n]*\]\([^)\n]*\)/g, " "));
  }
  const description = typeof n.data.description === "string" ? clean(n.data.description) : "";
  for (const v of [n.data.image].flat()) if (typeof v === "string") picture(v.replace(/^!?\[\[|\]\]$/g, ""));
  return {
    words: wordCount(prose.join("\n")) + wordCount(description),
    placeholders: [...found], openTasks,
    emptyHeadings: headings.filter((h) => !h.filled).map((h) => h.text),
  };
}

/** Is a line read now under this heading: is it the last one, or an ancestor of it? */
function isUnder(headings: { level: number }[], h: { level: number }): boolean {
  let level = Infinity;
  for (let i = headings.length - 1; i >= 0; i--) {
    if (headings[i].level < level) { if (headings[i] === h) return true; level = headings[i].level; }
  }
  return false;
}
