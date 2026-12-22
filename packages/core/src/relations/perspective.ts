/**
 * Who holds a relation to be so (RELATIONS.md §10.2). Every relation is the truth, what everyone
 * believes ("public"), what some note's people believe, or several of these:
 * - written plainly: true, and publicly known;
 * - secret (a secret note, field, kind or end): true, and not publicly known;
 * - a relationship note with `perspective: public` or `variant: claimed`: believed, not true;
 * - `perspective: "[[House Vikentiv]]"`: only they believe it; `[ truth, "[[…]]" ]`: true, and they know;
 * - a field with `claims: parents` (`claimed-parents`): what is believed instead of `parents`.
 *   While it is filled in, `parents` is the truth and GM-only.
 *
 * The relation graph (what the GM sees) and the redactor (what players get) both read the rules here.
 */
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import type { FieldDef } from "../schema.ts";
import { isSecret } from "../world.ts";
import { findKind } from "./registry.ts";

export const TRUTH = "truth", PUBLIC = "public";
/** `truth`, `public`, or the path of the note whose people hold it. */
export type Perspective = string;

const LINK = /\[\[([^\]|#^\n]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/;
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);
const baseOf = (k: string) => (k.includes("@") ? k.slice(0, k.indexOf("@")) : k);

/** The kind word of a relationship note: its `kind`, else its type's, through the schema's `extends` chain. */
export function noteKind(vault: Vault, n: NoteRecord): string {
  if (typeof n.data.kind === "string" && n.data.kind.trim()) return n.data.kind;
  const chain = vault.schemas.resolve(n.type)?.chain ?? [n.type];
  for (const t of chain) { const k = vault.relations.noteKinds.get(t); if (k) return k; }
  return "related";
}

export interface Held {
  truth: boolean;
  /** Everyone knows it, or believes it. */
  public: boolean;
  beliefs: VaultPath[];
  /** The note says so itself (`perspective`, `variant: claimed`). */
  explicit: boolean;
  errors: string[];
}

/** Who holds what a relationship note says. A perspective that can't be read counts as GM-only. */
export function heldBy(vault: Vault, n: NoteRecord): Held {
  const h: Held = { truth: true, public: true, beliefs: [], explicit: false, errors: [] };
  const items = asList(n.data.perspective);
  const claimed = typeof n.data.variant === "string" && n.data.variant.trim().toLowerCase() === "claimed";
  if (items.length || claimed) {
    h.explicit = true;
    h.truth = false; h.public = !items.length;
    for (const x of items) {
      const word = typeof x === "string" ? x.trim() : "";
      if (word.toLowerCase() === TRUTH) { h.truth = true; continue; }
      if (word.toLowerCase() === PUBLIC) { h.public = true; continue; }
      const name = LINK.exec(word)?.[1].trim() ?? word;
      const p = name ? vault.resolve(name) ?? vault.resolveLoose(name) : undefined;
      if (p && vault.get(p)) { if (!h.beliefs.includes(p)) h.beliefs.push(p); }
      else h.errors.push(`perspective: "${word || String(x)}" isn't truth, public or a note`);
    }
    if (!h.truth && !h.public && !h.beliefs.length) h.truth = true;   // nothing readable: the GM's
  }
  if (!vault.player && (isSecret(n, vault.config) || findKind(vault.relations, noteKind(vault, n))?.secret)) {
    if (h.explicit && h.public && !h.truth) h.errors.push("it is both secret and the public version: secret wins");
    h.public = false;
  }
  return h;
}

/** A relationship note the public doesn't know of: GM-only, like `secret: true`. */
export const isHiddenRelationship = (vault: Vault, n: NoteRecord): boolean =>
  !vault.player && vault.schemas.isA(n.type, "relationship") && !heldBy(vault, n).public;

export interface Claim {
  /** The field with the claim, and the one with the truth. */
  field: FieldDef;
  truth: string;
  kind: string;
  /** Which end of the relation this note is (`any` for symmetric kinds). */
  role: "from" | "to" | "any";
  /** Who it is claimed of: note paths, or lower-case names of people without a note. */
  others: Set<string>;
}

/** An end of a relation as a comparable id: the note's path, or the lower-case name. */
export function endId(vault: Vault, v: unknown): string | undefined {
  if (typeof v !== "string" || !v.trim()) return undefined;
  const m = LINK.exec(v);
  const name = (m ? m[1] : v).trim();
  const p = m ? vault.resolve(name) : undefined;
  return p && vault.get(p) ? p : name.toLowerCase();
}

/** The claims a note makes (`claimed-parents`): only fields that are filled in, at any date. */
export function claimsOf(vault: Vault, n: NoteRecord): Claim[] {
  const out: Claim[] = [];
  for (const f of vault.schemas.resolve(n.type)?.fields ?? []) {
    if (!f.claims || !f.kind) continue;
    const others = new Set<string>();
    for (const [k, v] of Object.entries(n.data)) if (baseOf(k) === f.name) for (const x of asList(v)) { const id = endId(vault, x); if (id) others.add(id); }
    if (!others.size) continue;
    const kind = findKind(vault.relations, f.kind);
    out.push({ field: f, truth: f.claims, kind: kind?.id ?? f.kind, role: kind?.symmetric ? "any" : f.inverse ? "to" : "from", others });
  }
  return out;
}

/** Everyone whose version of things some relationship note gives. */
export function believers(vault: Vault): VaultPath[] {
  const out = new Set<VaultPath>();
  for (const n of vault.notes.values()) if (n.data.perspective !== undefined && vault.schemas.isA(n.type, "relationship")) for (const b of heldBy(vault, n).beliefs) out.add(b);
  return [...out].sort((a, b) => vault.get(a)!.title.localeCompare(vault.get(b)!.title));
}

/** A `perspective` value (a word or a link) as a Perspective, or undefined if there is no such note. */
export function readPerspective(vault: Vault, v: string | undefined): Perspective | undefined {
  const s = v?.trim() ?? "";
  if (!s || s.toLowerCase() === TRUTH) return TRUTH;
  if (s.toLowerCase() === PUBLIC) return PUBLIC;
  const name = LINK.exec(s)?.[1].trim() ?? s;
  const p = vault.resolve(name) ?? vault.resolveLoose(name);
  return p && vault.get(p) ? p : undefined;
}
