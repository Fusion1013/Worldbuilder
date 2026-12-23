/** On the page of something that shows through on an echo's map (PLANES.md §4.5): where it is from, and making it differ here. */
import { echoOf, replacePlan, type Cursor, type Mutation, type NoteRecord, type Vault } from "@worldbuilder/core";

export function EchoSection({ vault, note, space, cursor, run, onOpen }: { vault: Vault; note: NoteRecord; space: string; cursor: Cursor; run: (label: string, ms: Mutation[]) => Promise<boolean>; onOpen: (path: string) => void }) {
  const e = echoOf(vault, space);
  if (!e || !(vault.shapeOn(note, space, cursor)?.echo || vault.placeOn(note, space, cursor)?.echo)) return null;
  const from = vault.maps(e.of)[0]?.title ?? e.of, here = vault.maps(space)[0]?.title ?? space;
  const change = replacePlan(vault, note, space, cursor, "change"), gone = replacePlan(vault, note, space, cursor, "remove"), bad = "error" in change ? change.error : null;
  const make = async (p: typeof change, label: string) => { if (!("error" in p) && await run(label, p.ms)) onOpen(p.path); };
  return (
    <section className="note-portal" data-testid="note-echo">
      <h3>Shows through</h3>
      <div className="muted">From {from}. A change to this note changes both maps.</div>
      <div className="time-row">
        <button disabled={!!bad} title={bad ?? `Makes a note that stands for ${note.title} on ${here} only, with the same outline to start from`} onClick={() => void make(change, `Change ${note.title} on ${here}`)} data-testid="echo-change">Change it here</button>
        <button disabled={!!bad} title={bad ?? `Makes a note that says ${note.title} isn't on ${here}. It stays on ${from}`} onClick={() => void make(gone, `Take ${note.title} off ${here}`)} data-testid="echo-remove">Take it away here</button>
      </div>
    </section>
  );
}
