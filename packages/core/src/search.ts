/**
 * Quick switcher (fuzzy title/alias matching) and full-text search with snippets.
 */
import { splitNote } from "./frontmatter.ts";
import type { NoteRecord } from "./types.ts";

/**
 * Fuzzy score of `query` against `text`: every query character must appear in order.
 * Higher is better; -1 = no match. Rewards prefixes, word starts and runs of consecutive characters.
 */
export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase().replace(/\s+/g, " ").trim(), t = text.toLowerCase();
  if (!q) return 0;
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - t.length;
  const sub = t.indexOf(q);
  if (sub >= 0) return 600 - sub - t.length / 10 + (/[\s\-_/(]/.test(t[sub - 1] ?? " ") ? 100 : 0);
  let score = 0, ti = 0, run = 0, first = -1;
  for (const ch of q) {
    if (ch === " ") { run = 0; continue; }
    const j = t.indexOf(ch, ti);
    if (j < 0) return -1;
    if (first < 0) first = j;
    const wordStart = j === 0 || /[\s\-_/(]/.test(t[j - 1]);
    run = j === ti ? run + 1 : 1;
    score += 10 + (wordStart ? 25 : 0) + run * 5 - Math.min(j - ti, 10);
    ti = j + 1;
  }
  return Math.max(1, score - first - t.length / 10);
}

export interface SwitcherHit { note: NoteRecord; score: number; matched: string; viaAlias: boolean }

/** Best notes for the quick switcher: title or any alias. */
export function quickSwitch(notes: Iterable<NoteRecord>, query: string, limit = 50): SwitcherHit[] {
  const out: SwitcherHit[] = [];
  for (const n of notes) {
    let best = fuzzyScore(query, n.title), matched = n.title, viaAlias = false;
    for (const a of n.aliases) {
      const s = fuzzyScore(query, a) - 5;
      if (s > best) { best = s; matched = a; viaAlias = true; }
    }
    if (best >= 0) out.push({ note: n, score: best, matched, viaAlias });
  }
  out.sort((a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title));
  return out.slice(0, limit);
}

export interface TextHit { note: NoteRecord; score: number; snippets: { line: number; text: string; ranges: [number, number][] }[] }

/**
 * Full-text search: every word must appear somewhere in the note (title, aliases, properties or body).
 * Quoted phrases count as one word. Returns up to three line snippets per note with match ranges.
 */
export function fullTextSearch(notes: Iterable<NoteRecord>, query: string, limit = 200): TextHit[] {
  const words = [...query.matchAll(/"([^"]+)"|(\S+)/g)].map((m) => (m[1] ?? m[2]).toLowerCase()).filter(Boolean);
  if (!words.length) return [];
  const out: TextHit[] = [];
  for (const n of notes) {
    const lower = (n.title + "\n" + n.aliases.join("\n") + "\n" + n.text).toLowerCase();
    if (!words.every((w) => lower.includes(w))) continue;
    const title = n.title.toLowerCase();
    let score = words.reduce((s, w) => s + (title.includes(w) ? 50 : 0) + Math.min(count(lower, w), 10), 0);
    const body = splitNote(n.text).body;
    const offset = n.text.length - body.length;
    const firstLine = n.text.slice(0, offset).split("\n").length - 1;
    const snippets: TextHit["snippets"] = [];
    const lines = body.split("\n");
    for (let li = 0; li < lines.length && snippets.length < 3; li++) {
      const L = lines[li], ll = L.toLowerCase();
      const ranges: [number, number][] = [];
      for (const w of words) { let k = ll.indexOf(w); while (k >= 0) { ranges.push([k, k + w.length]); k = ll.indexOf(w, k + w.length); } }
      if (!ranges.length) continue;
      // keep snippets short: a window around the first match
      const start = Math.max(0, Math.min(...ranges.map((r) => r[0])) - 40);
      const text = (start > 0 ? "…" : "") + L.slice(start, start + 160) + (L.length > start + 160 ? "…" : "");
      const shift = start > 0 ? 1 - start : 0;
      snippets.push({ line: firstLine + li, text, ranges: ranges.map(([a, b]) => [a + shift, b + shift] as [number, number]).filter(([a, b]) => a >= 0 && b <= text.length).sort((a, b) => a[0] - b[0]) });
    }
    if (!snippets.length) score -= 5;   // matched only in properties or title
    out.push({ note: n, score, snippets });
  }
  out.sort((a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title));
  return out.slice(0, limit);
}

function count(h: string, w: string) { let c = 0, k = h.indexOf(w); while (k >= 0) { c++; k = h.indexOf(w, k + w.length); } return c; }
