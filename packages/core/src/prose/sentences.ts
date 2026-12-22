/** A note's prose as sentences (PROSE-TO-STRUCTURE.md §5.1). */
import { splitNote } from "../frontmatter.ts";
import { splitLink } from "../links.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import type { WorkbenchSettings } from "../workbench/settings.ts";
import { sentenceHash, sentenceKey } from "./settings.ts";

export interface Sentence {
  note: VaultPath;
  /** The property it is in; otherwise the line of the body it starts on, counted from 1. */
  property?: string;
  line?: number;
  /** Which stretch of text it belongs to: a new one starts at each heading. */
  part: number;
  /** As written, links and all. */
  text: string;
  /** As a reader sees it. */
  plain: string;
  hash: string;
  /** From a GM-only callout or property. A GM-only note's sentences aren't marked here. */
  secret: boolean;
}

const cache = new WeakMap<WorkbenchSettings, WeakMap<NoteRecord, Sentence[]>>();

export function sentencesOf(vault: Vault, n: NoteRecord): Sentence[] {
  let m = cache.get(vault.workbench);
  if (!m) cache.set(vault.workbench, (m = new WeakMap()));
  let s = m.get(n);
  if (!s) m.set(n, (s = readSentences(n, vault.workbench.markers.text, vault.isSecretProperty(n, "description"))));
  return s;
}

const LINK = /!?\[\[([^\]\n]+)\]\]/g;
/** Text with its links as a reader sees them, and without emphasis marks. */
export const asRead = (s: string): string => s.replace(LINK, (_, inner: string) => { const l = splitLink(inner); return l.display ?? l.target.split("/").pop()!; }).replace(/[*_=]{2,}|(?<![\p{L}\p{N}])[*_]|[*_](?![\p{L}\p{N}])/gu, "").replace(/\s+/g, " ").trim();

const ABBREVIATIONS = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|St|Sr|Jr|Prof|Capt|Gen|Lt|Sgt|vs|etc|e\.g|i\.e|ca|approx|\p{Lu})\.$/u;

/** Cut text into sentences: `at` is where each starts. Links are kept whole. */
export function splitSentences(text: string): { at: number; text: string }[] {
  const mask = text.replace(LINK, (m) => "x".repeat(m.length));
  const out: { at: number; text: string }[] = [];
  let from = 0;
  const push = (to: number) => {
    const raw = text.slice(from, to), lead = raw.length - raw.trimStart().length;
    if (raw.trim()) out.push({ at: from + lead, text: raw.trim() });
    from = to;
  };
  for (const m of mask.matchAll(/[.!?…]+["'”’)*_]*\s+(?=["'“‘(*_]*[\p{Lu}\p{N}x])/gu)) {
    const end = m.index! + m[0].length;
    // an "x" may be a link or a lower-case word: only a link starts a sentence
    const next = /^["'“‘(*_]*/.exec(text.slice(end))![0].length + end;
    if (mask[next] === "x" && !text.startsWith("[[", next) && !text.startsWith("![[", next)) continue;
    if (ABBREVIATIONS.test(mask.slice(from, m.index! + 1))) continue;
    push(end);
  }
  push(text.length);
  return out;
}

export function readSentences(n: NoteRecord, markers: string[], secretDescription = false): Sentence[] {
  const out: Sentence[] = [];
  const byKey = new Map<string, Sentence>();
  const add = (text: string, where: { property?: string; line?: number }, part: number, secret: boolean) => {
    if (text.includes("???") || markers.some((m) => text.includes(m) && new RegExp(`(?<![\\p{L}\\p{N}_])${m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`, "u").test(text))) return;
    const plain = asRead(text), key = sentenceKey(plain);
    if (!key) return;
    const had = byKey.get(key);
    // said twice in one note: one sentence, and public if either is
    if (had) { if (!secret) had.secret = false; return; }
    const s: Sentence = { note: n.path, ...where, part, text, plain, hash: sentenceHash(plain), secret };
    byKey.set(key, s);
    out.push(s);
  };

  const body = splitNote(n.text).body.replace(/\r\n?/g, "\n");
  let fence: string | null = null, comment: string | null = null, callout: "none" | "skip" | "secret" = "none", part = 1;
  let para: { text: string; starts: { at: number; line: number }[]; secret: boolean } | null = null;
  const flush = () => {
    if (!para) return;
    for (const s of splitSentences(para.text)) add(s.text, { line: para.starts.filter((x) => x.at <= s.at).pop()!.line }, part, para.secret);
    para = null;
  };
  const lines = body.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (fence !== null) {
      const c = /^\s*(?:>\s?)*\s*(`{3,}|~{3,})\s*$/.exec(raw);
      if (c && c[1][0] === fence[0] && c[1].length >= fence.length) fence = null;
      continue;
    }
    let ln = "";
    for (let k = 0; k < raw.length; ) {
      if (comment) { const e = raw.indexOf(comment, k); if (e < 0) break; k = e + comment.length; comment = null; continue; }
      if (raw.startsWith("%%", k)) { comment = "%%"; k += 2; continue; }
      if (raw.startsWith("<!--", k)) { comment = "-->"; k += 4; continue; }
      ln += raw[k++];
    }
    const quoted = /^\s*>/.test(ln);
    if (!quoted) { if (callout !== "none") flush(); callout = "none"; }
    // as wikilinkSpans does: a secret callout, nested or not, lasts to the end of the quote
    else if (/^\s*(?:>\s*)+\[!secret\]/i.test(ln)) { flush(); callout = "secret"; continue; }
    else if (callout === "none") { flush(); callout = "skip"; }
    const t = ln.replace(/^\s*(?:>\s?)+/, "").trim();
    const f = /^(`{3,}|~{3,})/.exec(t);
    if (f) { flush(); fence = f[1]; continue; }
    if (callout === "skip") continue;
    if (!t || t.startsWith("|") || /^[-*_=\s]+$/.test(t) || /^[\p{L}\p{N}_ -]+::/u.test(t)) { flush(); continue; }
    if (/^#{1,6}\s/.test(t)) { flush(); part++; continue; }
    const item = /^(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?/.exec(t);
    const text = t.slice(item?.[0].length ?? 0).replace(/!\[\[[^\]\n]*\]\]|!\[[^\]\n]*\]\([^)\n]*\)|`[^`]*`/g, " ").replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, (m, x: string, at: number, all: string) => (all[at - 1] === "[" ? m : x));
    // a long line that runs on is a wrapped paragraph; a short one stands by itself
    if (para && (item || lines[i - 1].length < 60)) flush();
    if (!para) para = { text: "", starts: [], secret: callout === "secret" };
    if (para.text) para.text += " ";
    para.starts.push({ at: para.text.length, line: i + 1 });
    para.text += text;
  }
  flush();
  if (typeof n.data.description === "string") for (const s of splitSentences(n.data.description.replace(/\s*\n\s*/g, " "))) add(s.text, { property: "description" }, 0, secretDescription);
  return out;
}
