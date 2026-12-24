// Places that aren't on a map yet: the Explorer's Unplaced group and the start page (UX review 2 §5.6).
import { inWorkbench, type NoteRecord, type Vault } from "@worldbuilder/core";

const PLACED = /^(coords|shape|path)(@|$)/;

/** Notes of the types that extend `place`, without coordinates or a shape at any date. */
export function unplacedNotes(vault: Vault): NoteRecord[] {
  const out: NoteRecord[] = [];
  for (const n of vault.notes.values()) {
    if (n.place || !vault.schemas.isA(n.type, "place") || vault.schemas.isA(n.type, "map") || n.data["map-hidden"] === true) continue;
    if (Object.keys(n.data).some((k) => PLACED.test(k)) || !inWorkbench(vault, n)) continue;
    out.push(n);
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}
