/**
 * Lossless frontmatter editing (from the Phase 0 spike).
 *
 * Strategy: never re-serialize the whole document. Parse with the `yaml` package (the same
 * library Obsidian uses) only to find where each top-level key's value sits in the source text,
 * then splice new text into exactly that range. Everything else stays byte-for-byte identical.
 */
import { parseDocument, isMap, isSeq, isScalar, Scalar, stringify, type Document, type Node, type Pair } from "yaml";

/** Structural equality for parsed YAML values (plain data only). Works in the browser, unlike node:util. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => deepEqual(x, (b as unknown[])[i]));
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => deepEqual((a as any)[k], (b as any)[k]));
}

export interface SplitNote {
  bom: string;              // "﻿" or ""
  eol: "\n" | "\r\n";
  hasFrontmatter: boolean;
  open: string;             // "---" + eol
  yaml: string;             // frontmatter text between the fences (CRLF converted to LF when the block is uniformly CRLF)
  crlf: boolean;            // true if `yaml` was converted from uniform CRLF and must be converted back
  close: string;            // "---" + rest of the closing fence line incl. its eol (or "---" at EOF)
  body: string;             // everything after the closing fence, untouched
}

const FENCE = /^---[ \t]*$/;

export function splitNote(text: string): SplitNote {
  const bom = text.startsWith("﻿") ? "﻿" : "";
  const t = bom ? text.slice(1) : text;
  const firstNl = t.indexOf("\n");
  const eol: "\n" | "\r\n" = firstNl > 0 && t[firstNl - 1] === "\r" ? "\r\n" : "\n";
  const firstLine = (firstNl < 0 ? t : t.slice(0, firstNl)).replace(/\r$/, "");
  if (!FENCE.test(firstLine) || firstNl < 0) {
    return { bom, eol, hasFrontmatter: false, open: "", yaml: "", close: "", body: t, crlf: false };
  }
  // find closing fence line
  let pos = firstNl + 1;
  while (pos <= t.length) {
    const nl = t.indexOf("\n", pos);
    const lineEnd = nl < 0 ? t.length : nl;
    const line = t.slice(pos, lineEnd).replace(/\r$/, "");
    if (FENCE.test(line)) {
      const yamlRaw = t.slice(firstNl + 1, pos);
      const closeEnd = nl < 0 ? t.length : nl + 1;
      const crlf = eol === "\r\n" && !/(^|[^\r])\n/.test(yamlRaw) && !/\r(?!\n)/.test(yamlRaw);
      return {
        bom, eol, hasFrontmatter: true, crlf,
        open: t.slice(0, firstNl + 1),
        yaml: crlf ? yamlRaw.replace(/\r\n/g, "\n") : yamlRaw,
        close: t.slice(pos, closeEnd),
        body: t.slice(closeEnd),
      };
    }
    if (nl < 0) break;
    pos = nl + 1;
  }
  return { bom, eol, hasFrontmatter: false, open: "", yaml: "", close: "", body: t, crlf: false }; // unclosed fence = no frontmatter (Obsidian does the same)
}

export function joinNote(s: SplitNote): string {
  if (!s.hasFrontmatter) return s.bom + s.body;
  const y = s.crlf ? s.yaml.replace(/\n/g, "\r\n") : s.yaml;
  return s.bom + s.open + y + s.close + s.body;
}

export class FrontmatterError extends Error {}

export interface ParsedNote {
  split: SplitNote;
  doc: Document | null;
  data: Record<string, unknown>;
  errors: string[];
}

export function parseNote(text: string): ParsedNote {
  const split = splitNote(text);
  if (!split.hasFrontmatter) return { split, doc: null, data: {}, errors: [] };
  const doc = parseDocument(split.yaml, { keepSourceTokens: true, uniqueKeys: false });
  const errors = doc.errors.map((e) => e.message);
  let data: Record<string, unknown> = {};
  if (errors.length === 0) {
    const js = doc.toJS();
    if (js !== null && typeof js === "object" && !Array.isArray(js)) data = js as Record<string, unknown>;
    else if (js !== null) errors.push("frontmatter is not a mapping");
  }
  return { split, doc, data, errors };
}

// ---------- value rendering in the style of the existing node ----------

type Style = { flowSeq: boolean; quote: "plain" | "double" | "single"; indent: number };

function styleOf(node: Node | null | undefined, pairIndent: number): Style {
  const s: Style = { flowSeq: false, quote: "plain", indent: pairIndent + 2 };
  if (!node) return s;
  if (isSeq(node)) {
    s.flowSeq = !!node.flow;
    const first = node.items[0];
    if (isScalar(first)) s.quote = quoteOf(first);
    // block seq indentation: Obsidian writes "  - x" (2 spaces); others write "- x" (0)
    if (!node.flow && node.range) s.indent = -1; // resolved by caller from source text
  } else if (isScalar(node)) {
    s.quote = quoteOf(node);
  }
  return s;
}

function quoteOf(n: Scalar): Style["quote"] {
  if (n.type === Scalar.QUOTE_DOUBLE) return "double";
  if (n.type === Scalar.QUOTE_SINGLE) return "single";
  return "plain";
}

/** Render a scalar for inline use, honoring the preferred quote style when the value is a string.
 *  `ctx` matters: characters like `{` `,` `[` are fine in a plain block scalar but not inside `[...]`. */
export function renderScalar(v: unknown, quote: Style["quote"], ctx: "block" | "flow" = "block"): string {
  if (typeof v === "string") {
    if (v.includes("\n")) return JSON.stringify(v); // multi-line inside a list item: always double-quoted
    // dates ("1040-04-11"): YAML 1.1 readers (Obsidian) would turn them into timestamps; Calendarium wants text
    if (quote === "plain" && /^-?\d+-\d{1,2}(-\d{1,2})?$/.test(v)) return JSON.stringify(v);
    if (quote === "double") return JSON.stringify(v);
    if (quote === "single") return "'" + v.replace(/'/g, "''") + "'";
  }
  if (v === null || v === undefined) return ctx === "flow" ? "null" : "";
  if (ctx === "flow") {
    // let yaml decide whether the item needs quoting in flow context
    const out = stringify([v], { collectionStyle: "flow", flowCollectionPadding: false, lineWidth: 0 }).trim();
    return out.slice(1, -1);
  }
  return stringify(v, { lineWidth: 0 }).trimEnd();
}

function renderValue(v: unknown, st: Style, eolIndent: number): { inline: boolean; text: string } {
  if (Array.isArray(v)) {
    if (v.length === 0) return { inline: true, text: "[]" };
    if (st.flowSeq) return { inline: true, text: "[" + v.map((x) => renderScalar(x, st.quote, "flow")).join(", ") + "]" };
    const pad = " ".repeat(eolIndent);
    return { inline: false, text: v.map((x) => `${pad}- ${renderScalar(x, st.quote, x !== null && typeof x === "object" ? "flow" : "block")}`).join("\n") };
  }
  if (v !== null && typeof v === "object") {
    // nested objects: rendered as an indented block (rare in Obsidian-style notes)
    const body = stringify(v, { lineWidth: 0 }).trimEnd().split("\n").map((l) => " ".repeat(eolIndent) + l).join("\n");
    return { inline: false, text: body };
  }
  if (typeof v === "string" && v.includes("\n")) {
    // multi-line text: literal block scalar, keeping or stripping the final newline as given
    const chomp = v.endsWith("\n") ? (v.endsWith("\n\n") ? "+" : "") : "-";
    const body = (chomp === "" ? v.slice(0, -1) : chomp === "+" ? v.replace(/\n+$/, "") : v).split("\n");
    const pad = " ".repeat(eolIndent);
    const indicator = /^\s/.test(body[0]) ? String(eolIndent) : "";
    if (chomp === "+") { const extra = v.match(/\n+$/)![0].length - 1; for (let i = 0; i < extra; i++) body.push(""); }
    return { inline: true, text: `|${indicator}${chomp}\n` + body.map((l) => (l === "" ? "" : pad + l)).join("\n") };
  }
  return { inline: true, text: renderScalar(v, st.quote) };
}

function findPair(doc: Document, key: string): Pair | undefined {
  if (!isMap(doc.contents)) return undefined;
  const hits = doc.contents.items.filter((p) => isScalar(p.key) && String(p.key.value) === key);
  if (hits.length > 1) throw new FrontmatterError(`duplicate key "${key}"; refusing to edit`);
  return hits[0] as Pair | undefined;
}

function lineStart(text: string, i: number) { return text.lastIndexOf("\n", i - 1) + 1; }
function lineEndIncl(text: string, i: number) { const n = text.indexOf("\n", i); return n < 0 ? text.length : n + 1; }

/** Byte range [start, end) in yaml text covering the value of a pair, from right after "key:" to end of the value's last line content. */
function valueSpan(yaml: string, pair: Pair): { keyLineStart: number; afterColon: number; end: number } {
  const k = pair.key as Scalar;
  const keyStart = k.range![0];
  const keyEnd = k.range![1];
  const colon = yaml.indexOf(":", keyEnd);
  const v = pair.value as Node | null;
  let end: number;
  if (v && v.range) {
    end = v.range[1];
    // range[1] of block collections may already include the trailing newline; trim trailing whitespace/newlines
    while (end > colon + 1 && /[\n\r ]/.test(yaml[end - 1])) end--;
  } else {
    end = lineEndIncl(yaml, colon);
    if (yaml[end - 1] === "\n") end--;
    // null value: just after colon, but keep a trailing comment if present
    const c = yaml.slice(colon + 1, end);
    const hash = c.search(/\s#/);
    end = hash >= 0 ? colon + 1 + hash : end;
    while (end > colon + 1 && yaml[end - 1] === " ") end--;
  }
  return { keyLineStart: lineStart(yaml, keyStart), afterColon: colon + 1, end };
}

function blockSeqIndent(yaml: string, seq: Node): number {
  const s = seq.range![0];
  const ls = lineStart(yaml, s);
  return s - ls;
}

export interface Edit { start: number; end: number; text: string } // in frontmatter (LF) coordinates

/** Compute the text edit that sets key to value, preserving everything else. */
export function planSet(p: ParsedNote, key: string, value: unknown): Edit {
  if (p.errors.length) throw new FrontmatterError("frontmatter has errors; refusing to edit: " + p.errors[0]);
  const yaml = p.split.yaml;
  const pair = p.doc ? findPair(p.doc, key) : undefined;
  if (pair) {
    const span = valueSpan(yaml, pair);
    // Rule: unchanged values are never rewritten (keeps "1190.0", quoting and comments as they are)
    if (deepEqual(p.data[key], value)) return { start: span.afterColon, end: span.afterColon, text: "" };
    const keyCol = (pair.key as Scalar).range![0] - span.keyLineStart;
    const st = styleOf(pair.value as Node, keyCol);
    let ind = keyCol + 2;
    if (isSeq(pair.value) && !(pair.value as any).flow) ind = blockSeqIndent(yaml, pair.value as Node);
    else if (Array.isArray(value)) ind = keyCol + 2; // Obsidian style for new block lists
    const r = renderValue(value, st, ind);
    const text = r.inline ? (r.text === "" ? "" : " " + r.text) : "\n" + r.text;
    return { start: span.afterColon, end: span.end, text };
  }
  // a new dated value goes beside the others of its property
  const at = key.indexOf("@");
  if (at > 0) return planSetDated(p, key.slice(0, at), key.slice(at + 1), value);
  return planInsert(p, key, value, undefined);
}

/** Insert a new key. If `after` names an existing key, insert after it (and after its own dated siblings). */
export function planInsert(p: ParsedNote, key: string, value: unknown, after: string | undefined): Edit {
  const yaml = p.split.yaml;
  const st: Style = { flowSeq: false, quote: "plain", indent: 2 };
  if (typeof value === "string" && /^\[\[.*\]\]$/.test(value)) st.quote = "double"; // Obsidian quotes wikilinks
  if (Array.isArray(value) && value.some((x) => typeof x === "string" && /^\[\[/.test(x))) st.quote = "double";
  const numbers = (l: unknown[]) => l.every((x) => typeof x === "number");
  // short lists of numbers (coords, bounds) read best inline: coords: [1203.5, 884.2]
  if (Array.isArray(value) && value.length > 0 && value.length <= 4 && (numbers(value) || value.every((x) => Array.isArray(x) && numbers(x)))) st.flowSeq = true;
  const r = renderValue(value, st, 2);
  const keyText = /^[A-Za-z0-9_@\-.\/ ]+$/.test(key) && !/^[ -]/.test(key) ? key : JSON.stringify(key);
  const line = `${keyText}:${r.inline ? (r.text === "" ? "" : " " + r.text) : "\n" + r.text}\n`;
  let at = yaml.length;
  if (after && p.doc) {
    const pair = findPair(p.doc, after);
    if (pair) at = lineEndIncl(yaml, valueSpan(yaml, pair).end);
  }
  const needNl = at > 0 && yaml[at - 1] !== "\n";
  return { start: at, end: at, text: (needNl ? "\n" : "") + line };
}

/** Remove a key and its value lines (comments on their own lines above it are kept). */
export function planDelete(p: ParsedNote, key: string): Edit | null {
  if (!p.doc) return null;
  const pair = findPair(p.doc, key);
  if (!pair) return null;
  const span = valueSpan(p.split.yaml, pair);
  return { start: span.keyLineStart, end: lineEndIncl(p.split.yaml, span.end), text: "" };
}

/** Insert or update a dated value `key@date`, placed after the base key and its earlier-dated siblings. */
export function planSetDated(p: ParsedNote, key: string, date: string, value: unknown): Edit {
  const full = `${key}@${date}`;
  if (p.doc && findPair(p.doc, full)) return planSet(p, full, value);
  const siblings = Object.keys(p.data).filter((k) => k === key || (k.startsWith(key + "@") && k.slice(key.length + 1) < date));
  const after = siblings.sort((a, b) => (a === key ? -1 : b === key ? 1 : a.localeCompare(b))).at(-1);
  return planInsert(p, full, value, after);
}

export function applyEdit(text: string, p: ParsedNote, e: Edit): { text: string; inverse: Edit } {
  const y = p.split.yaml;
  const newYaml = y.slice(0, e.start) + e.text + y.slice(e.end);
  const inverse: Edit = { start: e.start, end: e.start + e.text.length, text: y.slice(e.start, e.end) };
  return { text: joinNote({ ...p.split, yaml: newYaml }), inverse };
}

/** Convenience: set a property on a note's text. Creates frontmatter if the note has none. */
export function setProperty(text: string, key: string, value: unknown): string {
  const p = parseNote(text);
  if (!p.split.hasFrontmatter) {
    const s = p.split;
    const created: SplitNote = { ...s, crlf: s.eol === "\r\n", hasFrontmatter: true, open: "---" + s.eol, yaml: "", close: "---" + s.eol };
    const p2: ParsedNote = { split: created, doc: null, data: {}, errors: [] };
    return applyEdit(joinNote(created), p2, planInsert(p2, key, value, undefined)).text;
  }
  return applyEdit(text, p, planSet(p, key, value)).text;
}

export function deleteProperty(text: string, key: string): string {
  const p = parseNote(text);
  const e = planDelete(p, key);
  return e ? applyEdit(text, p, e).text : text;
}

export function setDatedProperty(text: string, key: string, date: string, value: unknown): string {
  const p = parseNote(text);
  return applyEdit(text, p, planSetDated(p, key, date, value)).text;
}
