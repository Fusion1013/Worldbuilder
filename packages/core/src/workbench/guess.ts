/** What a missing note probably is, and where it would go (WORKBENCH.md §2, §5.1). */
import { splitNote } from "../frontmatter.ts";
import { headingsOf } from "../linking.ts";
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import type { Mutation } from "../mutations.ts";
import { TYPES_FOLDER, writeSchemaText } from "../schema.ts";
import { inWorkbench } from "./settings.ts";
import type { Wanted } from "./wanted.ts";

export interface NoteGuess {
  type?: string;
  /** Good enough to fill in; otherwise only worth suggesting. */
  sure: boolean;
  folder: string;
  props: Record<string, unknown>;
}

const commonest = <T>(xs: Iterable<T>): [T, number] | undefined => {
  const m = new Map<T, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1])[0];
};

/** Heading words that name a type under another name. */
const HEADING_WORDS: Record<string, string> = {
  people: "character", person: "character", leaders: "character", members: "character", inhabitants: "character",
  organizations: "faction", organisations: "faction", organization: "faction", groups: "faction", capital: "city", settlements: "city", locations: "landmark",
};

/**
 * The type of a missing note. A property that links to it says most: what the same property of other
 * notes points at, or the type its field asks for. The heading above a link is only a hint.
 */
function guessType(vault: Vault, w: Wanted): { type?: string; sure: boolean } {
  const votes: string[] = [];
  for (const m of w.mentions) {
    if (!m.property) continue;
    const from = vault.get(m.path)!.type, key = m.property.split("@")[0];
    const others: string[] = [];
    for (const n of vault.notes.values()) {
      if (n.type !== from || !inWorkbench(vault, n)) continue;
      for (const l of n.links) if (l.source.startsWith("property:") && l.source.slice(9).split("@")[0] === key) { const t = vault.typeOf(l.target); if (t && t !== "note") others.push(t); }
    }
    const c = commonest(others), field = vault.schemas.field(from, key);
    if (c && c[1] * 2 >= others.length) votes.push(c[0]);
    else if (!c && field?.target?.length) votes.push(field.target[0]);
  }
  const v = commonest(votes);
  if (v) return { type: v[0], sure: true };
  const words = new Map<string, string>();
  for (const [k, t] of Object.entries(HEADING_WORDS)) if (vault.schemas.has(t)) words.set(k, t);
  for (const t of vault.schemas.types()) for (const x of [t.replace(/-/g, " "), vault.schemas.resolve(t)!.name.toLowerCase()]) for (const p of [x, x + "s", x.replace(/y$/, "ies")]) words.set(p, t);
  const hints: string[] = [];
  for (const m of w.mentions) {
    if (m.line === undefined) continue;
    const h = headingsOf(splitNote(vault.get(m.path)!.text).body).filter((x) => x.line < m.line!).at(-1);
    const ws = h?.text.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter(Boolean) ?? [];
    find: for (let k = Math.min(3, ws.length); k > 0; k--) for (let i = 0; i + k <= ws.length; i++) {
      const t = words.get(ws.slice(i, i + k).join(" "));
      if (t) { hints.push(t); break find; }
    }
  }
  return { type: commonest(hints)?.[0], sure: false };
}

/**
 * The folder a new note of a type would go in: one that holds notes of that type already, the closest
 * to the notes it is mentioned in, then the fullest with what is in the folders below it (so a character with
 * nothing near goes in People, not in the biggest family's folder). A GM-only folder only when `secret`.
 */
export function folderFor(vault: Vault, type: string, near: VaultPath[] = [], secret = false): string {
  const folders = new Map<string, number>();
  for (const n of vault.notes.values()) {
    if (n.type !== type || !inWorkbench(vault, n)) continue;
    if (!secret && vault.config.secretFolders.some((f) => (n.folder + "/").startsWith(f + "/"))) continue;
    folders.set(n.folder, (folders.get(n.folder) ?? 0) + 1);
  }
  const shared = (a: string, b: string) => { const x = a.split("/"), y = b.split("/"); let k = 0; while (k < x.length && k < y.length && x[k] && x[k] === y[k]) k++; return k; };
  const close = (f: string) => near.reduce((k, p) => k + shared(f, p.split("/").slice(0, -1).join("/")), 0);
  const within = (f: string) => [...folders].reduce((k, [g, c]) => k + (g === f || f !== "" && g.startsWith(f + "/") ? c : 0), 0);
  return [...folders].map(([f]) => ({ f, count: within(f), close: close(f) })).sort((a, b) => b.close - a.close || b.count - a.count || a.f.localeCompare(b.f))[0]?.f ?? "";
}

/**
 * The folder the New note dialog starts with, given the open note. A plain `note` says nothing about where
 * it belongs, so it goes beside the open one (not in a GM-only folder, unless it is secret), else in the root.
 */
export function folderForNew(vault: Vault, type: string, open?: VaultPath | null, secret = false): string {
  if (type !== "note") return folderFor(vault, type, open ? [open] : [], secret);
  const f = (open && vault.get(open)?.folder) || "";
  return !secret && vault.config.secretFolders.some((x) => (f + "/").startsWith(x + "/")) ? "" : f;
}

/** What makes a type: its file, with its name and no fields. Nothing when it has one already. */
export function newTypeMutations(vault: Vault, type: string): Mutation[] {
  const path = `${TYPES_FOLDER}/${type}.yaml`;
  if (vault.schemas.has(type) || vault.fileText(path) !== null) return [];
  return [{ kind: "setText", path, text: writeSchemaText(null, { name: type[0].toUpperCase() + type.slice(1).replace(/-/g, " "), fields: [], marker: {}, label: {}, edit: {} }), baseText: null }];
}

/** A starting point for the New note dialog. */
export function guessNote(vault: Vault, w: Wanted): NoteGuess {
  const props: Record<string, unknown> = w.secretOnly ? { secret: true } : {};
  let { type, sure } = guessType(vault, w);
  // "1254APC - Erudi Founding": an event, with its year
  const dated = /^(\d{1,5})\s*\p{Lu}{1,4}\s*[-–—]\s*\S/u.exec(w.name);
  if (dated && vault.schemas.has("event")) {
    type = "event"; sure = true;
    const year = dated[1].padStart(4, "0");
    if (!("error" in vault.calendars.parse(year))) props["fc-date"] = year;
  }
  // a link with a folder only leads to a note in that folder
  const path = w.target.replace(/\.md$/i, "").split("/").slice(0, -1).join("/");
  return { type, sure, folder: path || (type ? folderFor(vault, type, w.mentions.map((m) => m.path), w.secretOnly) : ""), props };
}
