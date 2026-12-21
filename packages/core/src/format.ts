/**
 * Formatting transforms for the Text view's toolbar, keymap and insert menu (TEXT-EDITOR.md §5,
 * D-T8). Each takes the note body and a selection and returns the changes to make, in the body's
 * coordinates, plus where the selection goes afterwards (in the new body's coordinates). The
 * desktop app turns a result into one CodeMirror transaction; the tests apply it with `applyFormat`.
 */

export type InlineMark = "**" | "*" | "~~" | "==" | "`" | "%%";
export type BlockKind = { heading: number } | "bullet" | "number" | "task" | "quote";

export interface TextChange { from: number; to: number; insert: string }
export interface FormatResult { changes: TextChange[]; anchor: number; head: number }

/** Apply a result to the text it was made from: the new text and selection (for tests). */
export function applyFormat(text: string, r: FormatResult): { text: string; anchor: number; head: number } {
  let out = "", at = 0;
  for (const c of sorted(r.changes)) { out += text.slice(at, c.from) + c.insert; at = c.to; }
  return { text: out + text.slice(at), anchor: r.anchor, head: r.head };
}

const sorted = (cs: TextChange[]) => [...cs].sort((a, b) => a.from - b.from || a.to - b.to);

/** Where `pos` ends up after the changes. assoc > 0 puts it after text inserted exactly there. */
export function mapPos(changes: TextChange[], pos: number, assoc = 1): number {
  let d = 0;
  for (const c of sorted(changes)) {
    if (c.from > pos || (c.from === pos && c.to === pos && assoc < 0)) break;
    if (c.to <= pos) { d += c.insert.length - (c.to - c.from); continue; }
    return c.from + d + (assoc > 0 ? c.insert.length : 0);   // inside a replaced range
  }
  return pos + d;
}

interface Line { from: number; to: number; text: string; n: number }
function linesOf(text: string): Line[] {
  const out: Line[] = [];
  let from = 0, n = 1;
  for (const t of text.split("\n")) { out.push({ from, to: from + t.length, text: t, n: n++ }); from += t.length + 1; }
  return out;
}
const lineIndexAt = (lines: Line[], pos: number) => {
  let lo = 0, hi = lines.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lines[mid].from <= pos) lo = mid; else hi = mid - 1; }
  return lo;
};
/** The lines a selection covers; a selection ending at a line's start leaves that line out. */
function coveredLines(text: string, from: number, to: number): Line[] {
  const lines = linesOf(text);
  const a = lineIndexAt(lines, from);
  let b = lineIndexAt(lines, to);
  if (b > a && lines[b].from === to) b--;
  return lines.slice(a, b + 1);
}
const blank = (s: string) => s.trim() === "";

// ---------------------------------------------------------------- inline marks

const SPAN: Record<InlineMark, RegExp> = {
  "**": /\*\*(?!\s)(?:[^*]|\*(?!\*))+?(?<!\s)\*\*/g,
  "*": /(?<![*\\\w])\*(?![*\s])(?:\*\*[^*]+\*\*|[^*])+?(?<![\s*\\])\*(?!\*)|(?<![\w\\])_(?![_\s])[^_]+?(?<![\s_])_(?!\w)/g,
  "~~": /~~(?!\s)[^~]+?(?<!\s)~~/g,
  "==": /==(?!\s)[^=]+?(?<!\s)==/g,
  "`": /`[^`]+`/g,
  "%%": /%%[^%]*?%%/g,
};

/** Spans of a mark on one line: [start of the opening mark, end of the closing mark). */
function spansOf(line: string, mark: InlineMark): [number, number][] {
  const out: [number, number][] = [];
  const re = new RegExp(SPAN[mark].source, "g");
  for (let m: RegExpExecArray | null; (m = re.exec(line)); ) out.push([m.index, m.index + m[0].length]);
  return out;
}
/** The length of the mark that opens this span ("*" italic may be written "_"). */
const markLen = (mark: InlineMark) => mark.length;

/** Inline marks around a column of a line (for the toolbar's pressed state). */
export function marksAt(line: string, col: number): InlineMark[] {
  return (Object.keys(SPAN) as InlineMark[]).filter((m) => spansOf(line, m).some(([s, e]) => s < col && col < e));
}

const WORD = /[\p{L}\p{N}_'’-]/u;

/**
 * Toggle an inline mark. With a selection inside (or around) a span of the mark the span is
 * unwrapped; otherwise each line's selected text is wrapped, leaving out spaces at its ends. A bare
 * cursor acts on the word it touches, or inserts an empty pair to type into.
 */
export function toggleInline(text: string, from: number, to: number, mark: InlineMark): FormatResult {
  if (from > to) [from, to] = [to, from];
  const ml = markLen(mark);
  const lines = coveredLines(text, from, to);
  if (lines.length === 1) {
    const L = lines[0];
    const a = from - L.from, b = to - L.from;
    const spans = spansOf(L.text, mark);
    if (a === b) {
      // an empty pair at the cursor: take it away again
      if (L.text.slice(a - ml, a) === mark && L.text.slice(a, a + ml) === mark && !(mark === "*" && (L.text[a - 2] === "*" || L.text[a + 1] === "*"))) {
        const changes = [{ from: L.from + a - ml, to: L.from + a + ml, insert: "" }];
        return { changes, anchor: L.from + a - ml, head: L.from + a - ml };
      }
      const sp = spans.find(([s, e]) => s < a && a < e);
      if (sp) return unwrap(L, sp, ml, from, to);
      let ws = a, we = a;
      while (ws > 0 && WORD.test(L.text[ws - 1])) ws--;
      while (we < L.text.length && WORD.test(L.text[we])) we++;
      if (ws === we) {
        const changes = [{ from, to, insert: mark + mark }];
        return { changes, anchor: from + ml, head: from + ml };
      }
      const changes = [{ from: L.from + ws, to: L.from + ws, insert: mark }, { from: L.from + we, to: L.from + we, insert: mark }];
      const c = mapPos(changes, from, a === we ? -1 : 1);
      return { changes, anchor: c, head: c };
    }
    const sp = spans.find(([s, e]) => s <= a && b <= e);
    if (sp) return unwrap(L, sp, ml, from, to);
    return wrapLines(text, [L], from, to, mark);
  }
  // several lines: unwrap if every non-blank piece is already marked, else wrap the rest
  const pieces = lines.map((L) => piece(L, from, to));
  const live = pieces.filter((p) => p.b > p.a);
  const inSpan = (p: Piece) => spansOf(p.L.text, mark).find(([s, e]) => s <= p.a && p.b <= e);
  if (live.length && live.every((p) => inSpan(p))) {
    const changes: TextChange[] = [];
    for (const p of live) {
      const [s, e] = inSpan(p)!;
      changes.push({ from: p.L.from + s, to: p.L.from + s + ml, insert: "" }, { from: p.L.from + e - ml, to: p.L.from + e, insert: "" });
    }
    return { changes, anchor: mapPos(changes, from, 1), head: mapPos(changes, to, -1) };
  }
  return wrapLines(text, lines, from, to, mark);
}

interface Piece { L: Line; a: number; b: number }
/** The part of a line inside the selection, without spaces (or list and quote markers) at its ends. */
function piece(L: Line, from: number, to: number): Piece {
  let a = Math.max(0, from - L.from), b = Math.min(L.text.length, to - L.from);
  if (a === 0) a = prefixOf(L.text).length;
  while (a < b && /\s/.test(L.text[a])) a++;
  while (b > a && /\s/.test(L.text[b - 1])) b--;
  return { L, a, b };
}

function unwrap(L: Line, [s, e]: [number, number], ml: number, from: number, to: number): FormatResult {
  const changes = [{ from: L.from + s, to: L.from + s + ml, insert: "" }, { from: L.from + e - ml, to: L.from + e, insert: "" }];
  return { changes, anchor: mapPos(changes, from, 1), head: mapPos(changes, to, -1) };
}

function wrapLines(_text: string, lines: Line[], from: number, to: number, mark: InlineMark): FormatResult {
  const changes: TextChange[] = [];
  const pieces = lines.map((L) => piece(L, from, to));
  for (const p of pieces) {
    if (p.b <= p.a) continue;
    if (lines.length > 1 && spansOf(p.L.text, mark).some(([s, e]) => s <= p.a && p.b <= e)) continue;
    changes.push({ from: p.L.from + p.a, to: p.L.from + p.a, insert: mark }, { from: p.L.from + p.b, to: p.L.from + p.b, insert: mark });
  }
  if (!changes.length) {
    const changes2 = [{ from: to, to, insert: mark + mark }];
    return { changes: changes2, anchor: to + mark.length, head: to + mark.length };
  }
  const first = pieces.find((p) => p.b > p.a)!, last = [...pieces].reverse().find((p) => p.b > p.a)!;
  return { changes, anchor: mapPos(changes, first.L.from + first.a, 1), head: mapPos(changes, last.L.from + last.b, -1) };
}

// ---------------------------------------------------------------- line prefixes

const PREFIX = /^(\s*)((?:>[ \t]?)*)([ \t]*)(#{1,6}[ \t]+|[-*+][ \t]+\[[ xX]\](?:[ \t]+|$)|[-*+][ \t]+|\d+[.)][ \t]+)?/;
interface Prefix { indent: string; quote: string; inner: string; marker: string; length: number }
function prefixOf(line: string): Prefix & { length: number } {
  const m = PREFIX.exec(line)!;
  const [, indent, quote, inner, marker = ""] = m;
  return { indent, quote, inner, marker, length: m[0].length };
}
type Marker = { kind: "heading"; level: number } | { kind: "task"; done: boolean } | { kind: "bullet" } | { kind: "number"; n: number } | { kind: "none" };
function markerOf(marker: string): Marker {
  if (!marker) return { kind: "none" };
  if (marker[0] === "#") return { kind: "heading", level: marker.trim().length };
  const t = /^[-*+][ \t]+\[([ xX])\]/.exec(marker);
  if (t) return { kind: "task", done: t[1] !== " " };
  if (/^[-*+]/.test(marker)) return { kind: "bullet" };
  return { kind: "number", n: parseInt(marker, 10) };
}

export interface LineFormat {
  marks: InlineMark[];
  heading: number;
  list: "bullet" | "number" | "task" | null;
  done: boolean;
  quote: boolean;
  callout: string | null;
}

/** Formatting at a position, for the toolbar's pressed buttons. */
export function formatAt(text: string, pos: number): LineFormat {
  const lines = linesOf(text);
  const i = lineIndexAt(lines, pos);
  const L = lines[i];
  const p = prefixOf(L.text);
  const mk = markerOf(p.marker);
  let callout: string | null = null;
  if (p.quote) {
    for (let j = i; j >= 0 && /^\s*>/.test(lines[j].text); j--) {
      const c = /^\s*>\s*\[!([\w-]+)\]/.exec(lines[j].text);
      if (c) { callout = c[1].toLowerCase(); break; }
    }
  }
  return {
    marks: marksAt(L.text, pos - L.from),
    heading: mk.kind === "heading" ? mk.level : 0,
    list: mk.kind === "bullet" || mk.kind === "number" || mk.kind === "task" ? mk.kind : null,
    done: mk.kind === "task" && mk.done,
    quote: !!p.quote && !callout,
    callout,
  };
}

/**
 * Set or toggle a block format on every line the selection covers (blank lines are left alone
 * unless the cursor is on one). Applying a format every line already has takes it away; a task
 * command on tasks ticks or unticks them; a heading level replaces any list marker.
 */
export function setBlock(text: string, from: number, to: number, kind: BlockKind): FormatResult {
  if (from > to) [from, to] = [to, from];
  let lines = coveredLines(text, from, to);
  if (lines.length > 1) lines = lines.filter((L) => !blank(L.text));
  const parsed = lines.map((L) => ({ L, p: prefixOf(L.text), m: markerOf(prefixOf(L.text).marker) }));
  const changes: TextChange[] = [];
  const setMarker = (L: Line, p: Prefix, marker: string, keepIndent = true) => {
    const start = keepIndent ? p.indent.length + p.quote.length + p.inner.length : p.indent.length + p.quote.length;
    const end = p.indent.length + p.quote.length + p.inner.length + p.marker.length;
    const cur = L.text.slice(start, end);
    if (cur !== marker) changes.push({ from: L.from + start, to: L.from + end, insert: marker });
  };

  if (kind === "quote") {
    const all = parsed.every(({ p }) => p.quote);
    for (const { L, p } of parsed) {
      if (all) {
        const q = /^>[ \t]?/.exec(p.quote)!;
        changes.push({ from: L.from + p.indent.length, to: L.from + p.indent.length + q[0].length, insert: "" });
      } else if (!p.quote) changes.push({ from: L.from + p.indent.length, to: L.from + p.indent.length, insert: "> " });
    }
  } else if (typeof kind === "object") {
    const level = Math.max(0, Math.min(6, kind.heading));
    const all = level > 0 && parsed.every(({ m }) => m.kind === "heading" && m.level === level);
    for (const { L, p, m } of parsed) {
      if (all || level === 0) { if (m.kind === "heading") setMarker(L, p, ""); }
      else setMarker(L, p, "#".repeat(level) + " ", false);
    }
  } else if (kind === "task") {
    const tasks = parsed.every(({ m }) => m.kind === "task");
    const allDone = tasks && parsed.every(({ m }) => m.kind === "task" && m.done);
    for (const { L, p, m } of parsed) {
      if (tasks) {
        const i = L.text.indexOf("[", p.indent.length + p.quote.length + p.inner.length);
        changes.push({ from: L.from + i + 1, to: L.from + i + 2, insert: allDone ? " " : "x" });
      } else if (m.kind !== "task") setMarker(L, p, (m.kind === "bullet" ? p.marker.trimEnd() : "-") + " [ ] ");
    }
  } else {
    const all = parsed.every(({ m }) => m.kind === kind);
    let n = 1;
    if (kind === "number" && !all) {
      // carry on from a numbered item just above
      const ls = linesOf(text);
      const prev = ls[lines[0].n - 2];
      const pm = prev ? markerOf(prefixOf(prev.text).marker) : null;
      if (pm && pm.kind === "number") n = pm.n + 1;
    }
    for (const { L, p, m } of parsed) {
      if (all) setMarker(L, p, "");
      else if (kind === "bullet") { if (m.kind !== "bullet") setMarker(L, p, "- "); }
      else setMarker(L, p, `${n++}. `);
    }
  }
  const c = sorted(changes);
  if (from === to) { const x = mapPos(c, from, 1); return { changes: c, anchor: x, head: x }; }
  // a selection from the start of a line keeps the new marker inside it
  const atStart = from === 0 || text[from - 1] === "\n";
  return { changes: c, anchor: mapPos(c, from, atStart ? -1 : 1), head: mapPos(c, to, -1) };
}

// ---------------------------------------------------------------- inserts

/** Replace the selection with text, then select [selFrom, selTo) of the inserted text. */
export function insertAt(from: number, to: number, insert: string, selFrom = insert.length, selTo = selFrom): FormatResult {
  return { changes: [{ from, to, insert }], anchor: from + selFrom, head: from + selTo };
}

/**
 * Put a block on lines of its own: in place of the cursor's line when that is blank, else after
 * it, with blank lines between it and any text around it. `sel` is the selection inside `block`.
 */
export function insertBlock(text: string, from: number, to: number, block: string, sel: [number, number] = [block.length, block.length]): FormatResult {
  const lines = linesOf(text);
  const L = lines[lineIndexAt(lines, Math.max(from, to))];
  const replace = blank(L.text);
  const at = replace ? L.from : L.to;
  const before = replace ? lines[L.n - 2] : L;
  const after = lines[L.n];             // the line after the cursor's line
  const lead = (replace ? "" : "\n") + (before && !blank(before.text) ? "\n" : "");
  const trail = after && !blank(after.text) ? "\n" : "";
  const insert = lead + block + trail;
  return { changes: [{ from: at, to: L.to, insert }], anchor: at + lead.length + sel[0], head: at + lead.length + sel[1] };
}

/** Wrap the covered lines in a block, or insert an empty one on a blank line. */
function wrapBlock(text: string, from: number, to: number, open: string, close: string | null, prefix: string, empty: string, emptySel: number): FormatResult {
  const lines = coveredLines(text, Math.min(from, to), Math.max(from, to));
  if (lines.every((L) => blank(L.text))) return insertBlock(text, from, to, empty, [emptySel, emptySel]);
  const a = lines[0].from, b = lines[lines.length - 1].to;
  const inner = lines.map((L) => (prefix && blank(L.text) ? prefix.trimEnd() : prefix + L.text)).join("\n");
  const all = linesOf(text);
  const next = all[lines[lines.length - 1].n];
  const prev = all[lines[0].n - 2];
  const insert = (prev && !blank(prev.text) && !prefix ? "\n" : "") + open + "\n" + inner + (close !== null ? "\n" + close : "") + (next && !blank(next.text) ? "\n" : "");
  const end = a + insert.length - (next && !blank(next.text) ? 1 : 0);
  return { changes: [{ from: a, to: b, insert }], anchor: end, head: end };
}

/** A callout of a type around the covered lines (`> [!type] title`). */
export function wrapCallout(text: string, from: number, to: number, type: string, title = ""): FormatResult {
  const head = `> [!${type}]${title ? " " + title : ""}`;
  return wrapBlock(text, from, to, head, null, "> ", head + "\n> ", head.length + 3);
}

/** A fenced code block around the covered lines; the fence is longer than any inside. */
export function wrapCodeBlock(text: string, from: number, to: number, lang = ""): FormatResult {
  const inner = text.slice(Math.min(from, to), Math.max(from, to));
  const longest = Math.max(2, ...(inner.match(/`+/g) ?? []).map((s) => s.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return wrapBlock(text, from, to, fence + lang, fence, "", `${fence}${lang}\n\n${fence}`, fence.length + lang.length + 1);
}

export const TABLE_BLOCK = "| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |";
export function insertTable(text: string, from: number, to: number): FormatResult {
  return insertBlock(text, from, to, TABLE_BLOCK, [2, 10]);
}
export function insertRule(text: string, from: number, to: number): FormatResult {
  return insertBlock(text, from, to, "---");
}
export function insertDataview(text: string, from: number, to: number): FormatResult {
  const block = '```dataview\nLIST FROM ""\n```';
  const q = block.indexOf('""') + 1;
  return insertBlock(text, from, to, block, [q, q]);
}

/** `[[selection]]`, or unwrap a link the selection is in. */
export function toggleWikiLink(text: string, from: number, to: number, embed = false): FormatResult {
  if (from > to) [from, to] = [to, from];
  const L = coveredLines(text, from, to)[0];
  const re = /!?\[\[([^\]\n]*)\]\]/g;
  if (to <= L.to) {
    for (let m: RegExpExecArray | null; (m = re.exec(L.text)); ) {
      const s = L.from + m.index, e = s + m[0].length;
      if ((s < from && to < e) || (from !== to && s <= from && to <= e)) {
        const inner = m[1];
        const shown = inner.includes("|") ? inner.slice(inner.indexOf("|") + 1) : inner;
        return insertAt(s, e, shown, 0, shown.length);
      }
    }
  }
  const open = embed ? "![[" : "[[";
  const sel = text.slice(from, to);
  if (sel.includes("\n")) return insertAt(to, to, open + "]]", open.length);
  return insertAt(from, to, open + sel + "]]", open.length + sel.length);
}

const URL_RE = /^(?:https?|obsidian|mailto):\S+$/i;
export const isUrl = (s: string) => URL_RE.test(s.trim());

/** `[text](url)` with "url" selected to type over; a selected URL becomes the link's target. */
export function insertExternalLink(text: string, from: number, to: number): FormatResult {
  if (from > to) [from, to] = [to, from];
  const sel = text.slice(from, to);
  if (sel.includes("\n")) return insertAt(to, to, "[link](url)", 7, 10);
  if (isUrl(sel)) return insertAt(from, to, `[](${sel.trim()})`, 1);
  const shown = sel || "link";
  return insertAt(from, to, `[${shown}](url)`, shown.length + 3, shown.length + 6);
}

/** Pasting a URL over selected text links the text. Null when the paste should go as normal. */
export function pasteLink(text: string, from: number, to: number, pasted: string): FormatResult | null {
  if (from > to) [from, to] = [to, from];
  const sel = text.slice(from, to);
  if (!sel || sel.includes("\n") || isUrl(sel) || !isUrl(pasted)) return null;
  const ins = `[${sel}](${pasted.trim()})`;
  return insertAt(from, to, ins, ins.length);
}

/** The next free footnote number in a body. */
export function nextFootnote(text: string): number {
  let n = 0;
  for (const m of text.matchAll(/\[\^(\d+)\]/g)) n = Math.max(n, parseInt(m[1], 10));
  return n + 1;
}
/** `[^n]` after the selection and `[^n]: ` at the end of the note, with the cursor there. */
export function insertFootnote(text: string, from: number, to: number): FormatResult {
  const n = nextFootnote(text);
  const at = Math.max(from, to);
  const ref = `[^${n}]`;
  const tail = text.replace(/\s+$/, "");
  const sep = /\n\[\^[^\]]+\]:[^\n]*$/.test(tail) ? "\n" : "\n\n";
  const def = `${sep}[^${n}]: `;
  const changes: TextChange[] = [{ from: at, to: at, insert: ref }, { from: tail.length, to: text.length, insert: def }];
  if (tail.length < at) changes[1] = { from: text.length, to: text.length, insert: def };
  const end = applyFormat(text, { changes, anchor: 0, head: 0 }).text.length;
  return { changes: sorted(changes), anchor: end, head: end };
}

/** A secret callout, revealed in a session when one is given (`> [!secret] Revealed in [[Session 4]]`). */
export function wrapSecret(text: string, from: number, to: number, session?: string): FormatResult {
  return wrapCallout(text, from, to, "secret", session ? `Revealed in [[${session}]]` : "");
}

/**
 * Fill a template's `{{name}}` variables (and Templater's `<% tp.file.title %>`). Unknown names
 * are left as written.
 */
export function fillTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl
    .replace(/<%\s*tp\.file\.title\s*%>/g, (all) => vars.title ?? all)
    .replace(/\{\{\s*([\w-]+)\s*\}\}/g, (all, k: string) => (k in vars ? vars[k] : all));
}
