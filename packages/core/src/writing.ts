/**
 * Writing helpers for the Text view's extras (TEXT-EDITOR.md §8): the outline's sections and
 * section moves, backlinks with the lines that link, unlinked mentions and the fix that links one,
 * the player preview of a body being typed, task toggling, and names for pasted images.
 */
import { splitNote } from "./frontmatter.ts";
import type { TextChange } from "./format.ts";
import { headingsOf, linkTarget, wikilinkSpans } from "./linking.ts";
import { Redactor, type Lens } from "./secrets.ts";
import type { VaultPath } from "./types.ts";
import type { Vault } from "./vault.ts";


/** Apply non-overlapping changes, given in offsets of the original text. */
export function applyChanges(text: string, changes: TextChange[]): string {
  let out = text;
  for (const c of [...changes].sort((a, b) => b.from - a.from)) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  return out;
}

// ---------------------------------------------------------------- outline (§8.3)

export interface Section { level: number; text: string; line: number; endLine: number }

/** Headings with the lines their sections cover: up to the next heading of the same or a higher level. */
export function sectionsOf(body: string): Section[] {
  const hs = headingsOf(body);
  const total = body.replace(/\r\n?/g, "\n").split("\n").length;
  return hs.map((h, i) => {
    const next = hs.slice(i + 1).find((x) => x.level <= h.level);
    return { ...h, endLine: next ? next.line - 1 : total };
  });
}

/** Start offsets of each line (1-based index → offset), plus the text's length at the end. */
export function lineStarts(text: string): number[] {
  const out = [0, 0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") out.push(i + 1);
  out.push(text.length);
  return out;
}

/**
 * Move the section whose heading is on `line` to just before line `before` (null: the end).
 * Returns the changes, or null if the target is inside the section itself (nothing to do).
 */
export function moveSection(body: string, line: number, before: number | null): TextChange[] | null {
  const sec = sectionsOf(body).find((s) => s.line === line);
  if (!sec) return null;
  if (before !== null && before >= sec.line && before <= sec.endLine + 1) return null;
  const starts = lineStarts(body);
  const lines = starts.length - 2;
  const from = starts[sec.line];
  const to = sec.endLine >= lines ? body.length : starts[sec.endLine + 1];
  let block = body.slice(from, to);
  if (!block.endsWith("\n")) block += "\n";
  const parts: TextChange[] = [];
  if (before === null) {
    if (to >= body.length) return null;   // already last
    // after the last line, with a blank line between
    const sep = body.endsWith("\n\n") ? "" : body.endsWith("\n") ? "\n" : "\n\n";
    parts.push({ from, to, insert: "" }, { from: body.length, to: body.length, insert: sep + block.replace(/\s+$/, "") + "\n" });
    return parts;
  }
  // a blank line before the next heading keeps the Markdown readable
  if (block.replace(/\n+$/, "").length && !/\n\s*\n$/.test(block)) block += "\n";
  parts.push({ from, to, insert: "" }, { from: starts[before], to: starts[before], insert: block });
  return parts;
}

/** The section containing a line (the innermost heading at or above it). */
export function sectionAt(body: string, line: number): Section | undefined {
  let best: Section | undefined;
  for (const s of sectionsOf(body)) if (s.line <= line && line <= s.endLine) best = s;
  return best;
}

// ---------------------------------------------------------------- backlinks and mentions (§8.4)

export interface BacklinkLine { line: number; text: string }

/** For each note linking here, the lines that do (as they read, trimmed). */
export function backlinkLines(vault: Vault, path: VaultPath): { path: VaultPath; lines: BacklinkLine[] }[] {
  const out: { path: VaultPath; lines: BacklinkLine[] }[] = [];
  for (const b of vault.backlinks(path)) {
    const body = splitNote(b.text).body;
    const starts = lineStarts(body);
    const seen = new Set<number>();
    const lines: BacklinkLine[] = [];
    for (const s of wikilinkSpans(body)) {
      if (!s.target || vault.resolve(s.target) !== path) continue;
      const ln = lineOf(starts, s.from);
      if (seen.has(ln)) continue;
      seen.add(ln);
      lines.push({ line: ln, text: snippet(body.slice(starts[ln], starts[ln + 1]).replace(/\n$/, ""), s.from - starts[ln]) });
    }
    out.push({ path: b.path, lines });
  }
  return out;
}

export function lineOf(starts: number[], at: number): number {
  let lo = 1, hi = starts.length - 2;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= at) lo = mid; else hi = mid - 1; }
  return lo;
}

/** A line, cut to about 140 characters around a position. */
export function snippet(line: string, at: number): string {
  const t = line.replace(/^\s*(?:[-*+]\s+(?:\[.\]\s+)?|\d+[.)]\s+|>\s*|#{1,6}\s+)/, "");
  const shift = line.length - t.length;
  const pos = Math.max(0, at - shift);
  if (t.length <= 140) return t.trim();
  const start = Math.max(0, Math.min(pos - 60, t.length - 140));
  return (start > 0 ? "…" : "") + t.slice(start, start + 140).trim() + (start + 140 < t.length ? "…" : "");
}

/** The body with code, comments, links and URLs blanked out (same length), so only prose is left. */
export function proseMask(body: string): string {
  let out = "";
  let fence: string | null = null, comment = false;
  const lines = body.split("\n");
  for (let li = 0; li < lines.length; li++) {
    const ln = lines[li];
    const nl = li < lines.length - 1 ? "\n" : "";
    const f = /^\s*(`{3,}|~{3,})/.exec(ln);
    if (fence !== null) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      out += " ".repeat(ln.length) + nl; continue;
    }
    if (f && !comment) { fence = f[1]; out += " ".repeat(ln.length) + nl; continue; }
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
    const blank = (m: string) => " ".repeat(m.length);
    clean = clean.replace(/!?\[\[[^\]\n]*\]\]/g, blank)
      .replace(/\[[^\]\n]*\]\([^)\n]*\)/g, blank)
      .replace(/<!--.*?-->/g, blank)
      .replace(/\bhttps?:\/\/\S+/g, blank)
      .replace(/(^|\s)#[\p{L}\p{N}_/-]+/gu, (m) => blank(m))
      .replace(/^[\p{L}\p{N}_ -]+::.*$/u, (m) => blank(m));   // inline fields
    out += clean + nl;
  }
  return out;
}

export interface Mention { path: VaultPath; from: number; to: number; line: number; text: string; matched: string; table?: boolean }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The names a note goes by: its title and aliases (3 characters or more). */
export function namesOf(vault: Vault, path: VaultPath): string[] {
  const n = vault.get(path);
  if (!n) return [];
  const a = n.data.aliases ?? n.data.alias;
  const aliases = (Array.isArray(a) ? a : a !== undefined ? [a] : []).filter((x): x is string => typeof x === "string");
  return [...new Set([n.title, ...aliases].map((s) => s.trim()).filter((s) => s.length >= 3))].sort((x, y) => y.length - x.length);
}

/**
 * Other notes naming this one (title or alias, as a whole word, any case) in their prose without
 * a link: outside links, code, comments, URLs, tags and inline fields. Offsets are in the body.
 */
export function unlinkedMentions(vault: Vault, path: VaultPath, limit = 200): Mention[] {
  const names = namesOf(vault, path);
  if (!names.length) return [];
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${names.map(esc).join("|")})(?![\\p{L}\\p{N}_])`, "giu");
  const templates = vault.templatesFolder;
  const out: Mention[] = [];
  for (const n of vault.notes.values()) {
    if (n.path === path || (templates && n.path.startsWith(templates + "/"))) continue;
    const body = splitNote(n.text).body;
    const mask = proseMask(body.replace(/\r/g, " "));
    const starts = lineStarts(body);
    for (const m of mask.matchAll(re)) {
      const from = m.index!, to = from + m[0].length;
      const ln = lineOf(starts, from);
      // a note's heading that is its own title is the title written out, not a mention
      const lineText = body.slice(starts[ln], starts[ln + 1]).replace(/\r?\n$/, "");
      const h = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(lineText);
      if (h && h[1].trim().toLowerCase() === n.title.toLowerCase()) continue;
      out.push({ path: n.path, from, to, line: ln, matched: body.slice(from, to), ...(/^\s*(?:>\s*)*\|/.test(lineText) ? { table: true } : {}), text: snippet(body.slice(starts[ln], starts[ln + 1]).replace(/\n$/, ""), from - starts[ln]) });
      if (out.length >= limit) return out;
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path) || a.from - b.from);
}

/** The change that turns one mention into a link: `[[Title]]`, or `[[Title|as written]]` (with `\|` in a table row). */
export function linkMention(vault: Vault, m: Pick<Mention, "from" | "to" | "matched" | "table">, path: VaultPath): TextChange {
  const t = linkTarget(vault, path);
  return { from: m.from, to: m.to, insert: m.matched === t ? `[[${t}]]` : `[[${t}${m.table ? "\\|" : "|"}${m.matched}]]` };
}

// ---------------------------------------------------------------- player preview (§8.5)

export interface PlayerBody {
  /** Players don't know this note at all. */
  hidden: boolean;
  body: string;
  /** Secret callouts not yet revealed, and %% comments, left out. */
  secrets: number;
  comments: number;
}

/**
 * A body as players would see it under a lens: the same redaction that builds the player vault,
 * applied to the text being typed.
 */
export function stripForPlayers(vault: Vault, path: VaultPath, body: string, lens: Lens, redactor?: Redactor): PlayerBody {
  const n = vault.get(path);
  const r = redactor ?? new Redactor(vault, lens);
  const comments = (body.match(/%%[\s\S]*?%%/g) ?? []).length;
  const total = (body.match(/^\s*>\s*\[!secret\]/gim) ?? []).length;
  if (!n) return { hidden: false, body, secrets: 0, comments: 0 };
  if (r.isHidden(n)) return { hidden: true, body: "", secrets: total, comments };
  const out = r.redactBody(n, body);
  const revealed = (out.match(/^\s*>\s*\[!note\] Revealed/gim) ?? []).length - (body.match(/^\s*>\s*\[!note\] Revealed/gim) ?? []).length;
  return { hidden: false, body: out, secrets: Math.max(0, total - revealed), comments };
}

// ---------------------------------------------------------------- tasks (§8.7)

const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX/-])(\])/;

/** Lines (1-based) holding a task, in order, outside code. */
export function taskLines(body: string, fromLine = 1, toLine = Infinity): number[] {
  const out: number[] = [];
  let fence: string | null = null;
  body.replace(/\r\n?/g, "\n").split("\n").forEach((ln, i) => {
    const f = /^\s*(`{3,}|~{3,})/.exec(ln);
    if (fence !== null) { if (f && f[1][0] === fence[0]) fence = null; return; }
    if (f) { fence = f[1]; return; }
    const line = i + 1;
    if (line >= fromLine && line <= toLine && TASK.test(ln.replace(/^\s*>\s?/, ""))) out.push(line);
  });
  return out;
}

/** The change that ticks or unticks the task on a line, or null if there is none. */
export function toggleTask(body: string, line: number): TextChange | null {
  const starts = lineStarts(body);
  if (line < 1 || line > starts.length - 2) return null;
  const text = body.slice(starts[line], starts[line + 1]);
  const q = /^\s*>\s?/.exec(text)?.[0] ?? "";
  const m = TASK.exec(text.slice(q.length));
  if (!m) return null;
  const at = starts[line] + q.length + m[1].length;
  return { from: at, to: at + 1, insert: m[2] === " " ? "x" : " " };
}

// ---------------------------------------------------------------- images (§8.6)

/**
 * The folder pasted images go to, from Obsidian's `attachmentFolderPath`: "/" the vault's root,
 * "./" the note's folder, "./sub" a folder under it, anything else a vault folder. Unset: Attachments.
 */
export function attachmentFolder(setting: string | undefined, notePath: VaultPath): string {
  const dir = notePath.includes("/") ? notePath.slice(0, notePath.lastIndexOf("/")) : "";
  if (setting === undefined || setting === null || setting === "") return "Attachments";
  const s = setting.replace(/\\/g, "/").trim();
  if (s === "/") return "";
  if (s === "." || s === "./") return dir;
  if (s.startsWith("./")) return [dir, s.slice(2).replace(/\/+$/, "")].filter(Boolean).join("/");
  return s.replace(/^\/+|\/+$/g, "");
}

/** A free name for an image pasted into a note: "Greyford 1.png", "Greyford 2.png", … */
export function attachmentName(taken: (path: VaultPath) => boolean, folder: string, noteTitle: string, ext: string): VaultPath {
  const base = noteTitle.replace(/[\\/:*?"<>|#^[\]]/g, "").trim() || "Pasted image";
  for (let i = 1; ; i++) {
    const p = (folder ? folder + "/" : "") + `${base} ${i}.${ext}`;
    if (!taken(p)) return p;
  }
}
