/** What the text says about a field that is still empty, shown where that field is (PROSE-TO-STRUCTURE.md §6). */
import { useDeferredValue, useMemo, useState } from "react";
import { acceptPlan, foundFor, isPlainYes, suggestionsFor, type AcceptPlan, type Mutation, type NoteRecord, type Suggestion, type Vault } from "@worldbuilder/core";
import { Said, showFact, spanText, valueText } from "./FromTextTab.tsx";

/** One value with its sentence. What can't be answered with a plain yes is opened in From text instead. */
function Value({ vault, s, field, onAccept, onLook }: { vault: Vault; s: Suggestion; field?: boolean; onAccept: (p: AcceptPlan, el: HTMLElement) => void; onLook?: () => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const x = s.sources[0], span = spanText(vault, s), from = x.note !== s.note ? vault.get(x.note)?.title : undefined;
  const accept = (el: HTMLElement) => { const p = acceptPlan(vault, [{ s }]); if (p.error) setProblem(p.error); else onAccept(p, el); };
  return (
    <div className="wk-found" data-testid="found-value">
      <span className="muted">{field ? `${s.field || s.fields[0]} →` : "Found in the text:"}</span> <b>{valueText(vault, s)}</b>{span && <span className="muted">{span}</span>}
      {isPlainYes(s) ? <button className="primary" onClick={(e) => accept(e.currentTarget)} data-testid="found-accept">Accept</button>
        : onLook && <button onClick={() => { showFact(s); onLook(); }} title="It needs a year or a choice first" data-testid="found-look">Look…</button>}
      <div className="wk-said"><Said s={x} />{from && ` in ${from}`}</div>
      {problem && <div className="wk-problem" role="alert">{problem}</div>}
    </div>
  );
}

export function FoundValues({ vault, note, names, onAccept, onLook }: { vault: Vault; note: NoteRecord; names: string[]; onAccept: (p: AcceptPlan, el: HTMLElement) => void; onLook: () => void }) {
  return <>{foundFor(vault, note.path, names).slice(0, 3).map((s) => <Value key={s.id} vault={vault} s={s} onAccept={onAccept} onLook={onLook} />)}</>;
}

/** One line in the note panel: "2 facts in the text". */
export function FoundLine({ vault, version, note, run, onLook }: { vault: Vault; version: number; note: NoteRecord; run: (label: string, ms: Mutation[]) => Promise<boolean>; onLook?: () => void }) {
  const [open, setOpen] = useState(false);
  // the note itself never waits for this
  const ready = useDeferredValue(version, -1);
  const list = useMemo(() => (ready < 0 ? [] : suggestionsFor(vault, note.path)), [vault, note.path, ready]);
  if (vault.player || !list.length) return null;
  return (
    <div className="expected-line found-line small" data-testid="found-line">
      <button className="linkish" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} {list.length} fact{list.length === 1 ? "" : "s"} in the text</button>
      {open && list.map((s) => <Value key={s.id} vault={vault} s={s} field onLook={onLook} onAccept={(p) => void run(p.label, p.mutations)} />)}
    </div>
  );
}
