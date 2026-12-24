/** One line in the note panel: how many of the expected fields this note has (WORKBENCH.md §5.3). */
import { useState } from "react";
import { expectedOf, notNeededMutations, type Mutation, type NoteRecord, type Vault } from "@worldbuilder/core";
import { fieldName } from "../fieldnames.ts";

export function ExpectedLine({ vault, note, run }: { vault: Vault; note: NoteRecord; run: (label: string, ms: Mutation[]) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  if (vault.player) return null;
  const { filled, missing } = expectedOf(vault, note);
  const total = filled.length + missing.length;
  if (!total) return null;
  if (!missing.length) return <div className="expected-line muted small" data-testid="expected-line">✓ Has {total === 1 ? "the expected field" : `all ${total} expected fields`}</div>;
  return (
    <div className="expected-line small" data-testid="expected-line">
      <button className="linkish" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} {filled.length} of {total} expected fields</button>
      {open && <ul>{missing.map((f) => (
        <li key={f.key}>
          <button className="linkish" title="Go to it below" onClick={(e) => {
            const panel = e.currentTarget.closest(".note-panel");
            const at = f.names.map((n) => panel?.querySelector<HTMLElement>(`.prop-row [aria-label="${CSS.escape(n)}"], .prop-row [aria-label="${CSS.escape(`Add to ${n}`)}"]`)).find(Boolean);
            at?.focus();
          }}>{f.names.map((n) => fieldName(vault, note.type, n)).join(" or ")}</button>
          <button className="icon" title="Not needed: this note is meant to go without it" aria-label={`Not needed: ${f.names.join(" or ")}`} onClick={() => void run(`${note.title} goes without ${f.names.join(" or ")}`, notNeededMutations(note, [f.names[0]], true))}>×</button>
        </li>
      ))}</ul>}
    </div>
  );
}
