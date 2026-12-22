/** Notes that are barely written or say themselves that they aren't done (WORKBENCH.md §5.2). */
import { parseDocument, isMap } from "yaml";
import type { Mutation } from "../mutations.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { noteFacts } from "./facts.ts";
import { inWorkbench, notNeededOf } from "./settings.ts";

/** Fewer words than this is thin, when the type doesn't say (`expected.words`). */
export const THIN_WORDS = 25;

/**
 * Why a note is listed. `key` is what `not-needed` calls it: `words`, `placeholder`, `tasks`,
 * `unlinked`, or the name of a marker property (`todo`, `draft`).
 */
export interface Reason { key: string; text: string }
export interface Unfinished {
  note: NoteRecord;
  reasons: Reason[];
  words: number;
  /** How many notes link here. */
  links: number;
  emptyHeadings: string[];
}

/** How many words a finished note of this type has at least; 0 when its length doesn't matter. */
export function expectedWords(vault: Vault, type: string): number {
  const own = vault.schemas.resolve(type)?.expected?.words;
  if (own !== undefined) return own;
  // notes without a type promise nothing; the content of these is data
  if (type === "note" || ["map", "board", "relationship"].some((t) => vault.schemas.isA(type, t))) return 0;
  return THIN_WORDS;
}

/** How many notes link to each note, templates and left-out folders aside. */
export function linkCounts(vault: Vault): (path: VaultPath) => number {
  return (path) => vault.backlinks(path).reduce((k, b) => k + (inWorkbench(vault, b) ? 1 : 0), 0);
}

export interface UnfinishedOptions {
  scope?: (n: NoteRecord) => boolean;
  /** List notes nothing links to as well. */
  unlinked?: boolean;
  /** List what `not-needed` waves through, instead of what it doesn't. */
  notNeeded?: boolean;
}

/** Most linked first, then the shortest. */
export function unfinishedNotes(vault: Vault, opts: UnfinishedOptions = {}): Unfinished[] {
  const out: Unfinished[] = [];
  const links = linkCounts(vault);
  for (const n of vault.notes.values()) {
    if (!inWorkbench(vault, n) || (opts.scope && !opts.scope(n))) continue;
    const f = noteFacts(vault, n);
    const reasons: Reason[] = [];
    const need = expectedWords(vault, n.type);
    if (f.words < need) reasons.push({ key: "words", text: f.words === 0 ? "nothing written" : `${f.words} word${f.words === 1 ? "" : "s"}` });
    for (const k of vault.workbench.markers.properties) {
      const v = n.data[k];
      const said = (Array.isArray(v) ? v : [v]).filter((x) => x !== undefined && x !== null && x !== false && x !== "");
      if (said.length) reasons.push({ key: k, text: said.every((x) => x === true) ? k : `${k}: ${said.map((x) => (typeof x === "object" ? JSON.stringify(x) : String(x))).join("; ")}` });
    }
    if (f.placeholders.length) reasons.push({ key: "placeholder", text: `placeholder: ${f.placeholders.join(", ")}` });
    if (f.openTasks) reasons.push({ key: "tasks", text: `${f.openTasks} open task${f.openTasks === 1 ? "" : "s"}` });
    const count = reasons.length || opts.unlinked ? links(n.path) : 0;
    if (opts.unlinked && !count && n.type !== "note") reasons.push({ key: "unlinked", text: "nothing links here" });
    if (!reasons.length) continue;
    const skip = notNeededOf(n);
    const waved = (r: Reason) => skip.has("all") || skip.has(r.key.toLowerCase());
    const shown = reasons.filter((r) => waved(r) === !!opts.notNeeded);
    if (shown.length) out.push({ note: n, reasons: shown, words: f.words, links: count, emptyHeadings: f.emptyHeadings });
  }
  return out.sort((a, b) => b.links - a.links || a.words - b.words || a.note.title.localeCompare(b.note.title));
}

/** Set how many words a type's notes should have (`expected.words`). Nothing for a type without a schema. */
export function expectedWordsMutations(vault: Vault, type: string, words: number): Mutation[] {
  const path = vault.schemas.byType.get(type)?.path;
  const prev = path ? vault.fileText(path) : null;
  if (!path || prev === null) return [];
  const doc = parseDocument(prev);
  if (doc.errors.length || !isMap(doc.contents)) return [];
  if (doc.hasIn(["expected"]) && !isMap(doc.getIn(["expected"]))) doc.deleteIn(["expected"]);
  doc.setIn(["expected", "words"], words);
  return [{ kind: "setText", path, text: doc.toString({ lineWidth: 0 }), baseText: prev }];
}
