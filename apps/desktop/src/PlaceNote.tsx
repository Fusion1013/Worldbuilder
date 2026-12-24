// Which note goes on the map (UX review 2 §5.5): places that aren't on one come first. From "+ Place" the
// note is chosen here and the next click on the map says where; from the map's own menu it goes to that point.
import { useMemo, useState } from "react";
import { quickSwitch, type NoteRecord, type Vault } from "@worldbuilder/core";
import { colorOf } from "./mapstyle.ts";
import { unplacedNotes } from "./unplaced.ts";
import { FloatingForm } from "./workspace/ask.tsx";

const MOST = 40;

export function PlaceNoteForm({ vault, at, doc, here, onPick, onNew, onClose }: {
  vault: Vault; at: { x: number; y: number } | null; doc: Document;
  /** The point is known already. */
  here: boolean;
  onPick: (path: string) => void; onNew: (name: string) => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const waiting = useMemo(() => unplacedNotes(vault), [vault]);
  const name = q.trim();
  const list = useMemo<NoteRecord[]>(() => {
    if (!name) return waiting.slice(0, MOST);
    const is = new Set(waiting.map((n) => n.path)), hits = quickSwitch(vault.notes.values(), name, MOST).map((h) => h.note).filter((n) => !vault.schemas.isA(n.type, "map"));
    return [...hits.filter((n) => is.has(n.path)), ...hits.filter((n) => !is.has(n.path))];
  }, [vault, waiting, name]);
  const last = list.length, cur = Math.min(i, last);   // the last row makes a new note
  const pick = (k: number) => { onClose(); if (list[k]) onPick(list[k].path); else onNew(name); };
  return (
    <FloatingForm at={at} doc={doc} label="Place a note on the map" testid="place-note" onCancel={onClose} onOutside={onClose} onSubmit={() => pick(cur)}>
      <h3>{here ? "Place here" : "Place on the map"}</h3>
      <input type="search" value={q} data-autofocus data-testid="place-find" placeholder="Find a note, or name a new one" aria-label="Find a note"
        onChange={(e) => { setQ(e.target.value); setI(0); }}
        onKeyDown={(e) => { const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0; if (d) { e.preventDefault(); setI((cur + d + last + 1) % (last + 1)); } }} />
      <div className="add-field-items" role="listbox" aria-label="Notes">
        {!name && waiting.length > 0 && <div className="muted small">Not on a map yet{waiting.length > MOST ? ` (${MOST} of ${waiting.length}; type to find the others)` : ""}</div>}
        {list.map((n, k) => (
          <button type="button" key={n.path} role="option" aria-selected={k === cur} className={"one-line" + (k === cur ? " on" : "")} ref={k === cur ? (el) => { el?.scrollIntoView({ block: "nearest" }); } : undefined}
            onMouseMove={() => setI(k)} onClick={() => pick(k)} data-testid="place-option">
            <span className="dot" style={{ background: n.place ? colorOf(vault, n.type) : "transparent", borderColor: colorOf(vault, n.type) }} /> {n.title} <span className="muted small">{n.type}{n.place ? " · on a map already: it moves" : ""}</span>
          </button>
        ))}
        <button type="button" role="option" aria-selected={cur === last} className={"one-line" + (cur === last ? " on" : "")} onMouseMove={() => setI(last)} onClick={() => pick(last)} data-testid="place-new">+ New note{name ? ` “${name}”` : ""}…</button>
      </div>
      {!here && <div className="muted small">Then click the map where it is.</div>}
    </FloatingForm>
  );
}
