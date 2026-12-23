/**
 * Map anchors (RELATIONS.md §7.2): where a note without coordinates goes on the map. Each type has
 * an anchor rule, a chain of steps tried in order at the time cursor (`anchor:` in its schema):
 *   coords      its own place (coords, or the place its `at` names)
 *   shape       the middle of its own area
 *   home        a link property: that note's anchor, followed the same way
 *   house.seat  a property of the note another property links to
 *   <-ruler     the places whose `ruler` is this note (the biggest settlement first)
 */
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Cursor } from "../time.ts";
import type { Vault } from "../vault.ts";
import { labelPointOf } from "../geometry.ts";

export interface MapAnchor {
  /** The placed note the anchor ends at (the note itself when it has a place). */
  place: VaultPath;
  space: string;
  x: number;
  y: number;
  /** The steps that led there, for "seat of House Aldor, home of Queen Isra". Empty for its own place. */
  via: { step: string; note: VaultPath }[];
}

/** Used by types whose schema has no `anchor:`. */
export const DEFAULT_ANCHOR = ["coords", "shape", "at", "home", "seat", "capital", "territory", "leader", "<-ruler", "faction"];

export function anchorRule(vault: Vault, type: string): string[] {
  return vault.schemas.resolve(type)?.anchor ?? DEFAULT_ANCHOR;
}

const linkNames = (v: unknown): string[] => (Array.isArray(v) ? v : [v])
  .flatMap((x) => { const m = typeof x === "string" ? /\[\[([^\]|#]+)/.exec(x) : null; return m ? [m[1].trim()] : []; });

/** Finds anchors at one date. Keeps what it found, so make a new one when the vault or the date changes. */
export class AnchorFinder {
  private found = new Map<VaultPath, MapAnchor | null>();
  private open = new Set<VaultPath>();
  private reverse = new Map<string, Map<VaultPath, VaultPath[]>>();
  readonly vault: Vault;
  readonly at: Cursor;

  constructor(vault: Vault, at: Cursor) { this.vault = vault; this.at = at; }

  of(path: VaultPath): MapAnchor | undefined {
    const hit = this.found.get(path);
    if (hit !== undefined) return hit ?? undefined;
    if (this.open.has(path)) return undefined;   // home of a note that lives with us: a loop
    const n = this.vault.get(path);
    if (!n) return undefined;
    this.open.add(path);
    let a: MapAnchor | undefined;
    for (const step of anchorRule(this.vault, n.type)) if ((a = this.step(n, step))) break;
    this.open.delete(path);
    // a miss while following someone else's chain may only be the loop guard: don't keep it
    if (a || !this.open.size) this.found.set(path, a ?? null);
    return a;
  }

  private step(n: NoteRecord, step: string): MapAnchor | undefined {
    const { vault, at } = this;
    if (step === "coords") {
      const p = vault.time.placeAt(n, at);
      return p && { place: n.path, space: p.space, x: p.x, y: p.y, via: [] };
    }
    if (step === "shape") {
      const s = vault.shapeAt(n, at);
      const p = s && labelPointOf(s.shape);
      return p ? { place: n.path, space: s!.space, x: p[0], y: p[1], via: [] } : undefined;
    }
    if (step.startsWith("<-")) return this.follow(n, step, this.pointingAt(n.path, step.slice(2).trim()));
    // a property, or a property of the note a property links to
    let from: NoteRecord[] = [n];
    const keys = step.split(".");
    for (const key of keys.slice(0, -1)) from = from.flatMap((x) => this.targets(x, key)).map((p) => vault.get(p)!);
    return this.follow(n, step, from.flatMap((x) => this.targets(x, keys.at(-1)!)));
  }

  private follow(n: NoteRecord, step: string, targets: VaultPath[]): MapAnchor | undefined {
    for (const p of targets) {
      const t = this.vault.get(p);
      if (!t || p === n.path || !this.vault.time.exists(t, this.at)) continue;
      const a = this.of(p);
      if (a) return { ...a, via: [{ step, note: n.path }, ...a.via] };
    }
    return undefined;
  }

  private targets(n: NoteRecord, key: string): VaultPath[] {
    return linkNames(this.vault.time.valueAt(n, key, this.at)).map((x) => this.vault.resolve(x)).filter((p): p is VaultPath => !!p);
  }

  /** Notes whose `key` links here now: settlements by population, then other places, then areas. */
  private pointingAt(path: VaultPath, key: string): VaultPath[] {
    let index = this.reverse.get(key);
    if (!index) {
      index = new Map();
      for (const n of this.vault.notes.values()) {
        if (!Object.keys(n.data).some((k) => k === key || k.startsWith(key + "@"))) continue;
        if (!this.vault.schemas.isA(n.type, "place") || !this.vault.time.exists(n, this.at)) continue;
        for (const t of this.targets(n, key)) { const l = index.get(t); if (l) l.push(n.path); else index.set(t, [n.path]); }
      }
      const size = (p: VaultPath) => {
        const n = this.vault.get(p)!, pop = this.vault.time.valueAt(n, "population", this.at);
        return typeof pop === "number" ? pop + 1 : this.vault.schemas.isA(n.type, "region") ? 0 : 0.5;
      };
      for (const l of index.values()) l.sort((a, b) => size(b) - size(a) || a.localeCompare(b));
      this.reverse.set(key, index);
    }
    return index.get(path) ?? [];
  }
}

/** The property to set when a note without a place is dropped on one: its rule's first link to a place (`home`, `seat`). */
export function anchorField(vault: Vault, type: string): string | undefined {
  const isPlace = (t: string) => vault.schemas.isA(t, "place");
  for (const step of anchorRule(vault, type)) {
    if (step === "at" || step.includes(".") || step.startsWith("<-")) continue;
    const f = vault.schemas.field(type, step);
    if (f?.type === "link" && f.target?.length && f.target.every(isPlace)) return step;
  }
  return undefined;
}
