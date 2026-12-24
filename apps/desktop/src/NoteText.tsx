// The note's text as it reads, in the Inspector (UX review 2 §4.4): the first lines of it, and a way to
// the Text view, which is where it is written.
import { useEffect, useMemo, useRef, useState } from "react";
import { splitNote, type NoteRecord, type Vault } from "@worldbuilder/core";
import { Markdown, type MdContext } from "./markdown/render.tsx";

export function NoteText({ vault, version, note, onOpen, onEdit }: { vault: Vault; version: number; note: NoteRecord; onOpen: (path: string) => void; onEdit?: (line?: number) => void }) {
  const body = splitNote(note.text).body;
  const box = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => setAll(false), [note.path]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => setLong(el.scrollHeight > el.clientHeight + 4 || all);
    look();
    const ro = new ResizeObserver(look);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    return () => ro.disconnect();
  }, [body, all, note.path]);
  // a heading that says the note's name again says nothing here
  const lines = body.split("\n"), first = lines.findIndex((l) => l.trim());
  const named = first >= 0 && /^#\s+/.test(lines[first]) && lines[first].replace(/^#\s+/, "").trim().toLowerCase() === note.title.toLowerCase();
  const shown = named ? lines.map((l, i) => (i === first ? "" : l)).join("\n") : body;
  const empty = !shown.trim();
  const lineAt = (t: Element) => Number(t.closest<HTMLElement>("[data-line]")?.dataset.line?.split("-")[0]) || undefined;
  const ctx = useMemo<MdContext>(() => ({ vault, note, onOpen, gm: !vault.player, headingShift: 2, version }), [vault, note, onOpen, version]);
  return (
    <div className="note-text" data-testid="note-text">
      {empty ? <div className="muted">Nothing written yet.</div> : (
        <div ref={box} className={"note-text-box" + (all ? " all" : "") + (long && !all ? " cut" : "")} title={onEdit ? "Double-click a paragraph to write there" : undefined}
          onDoubleClick={onEdit && ((e) => { if (!(e.target as Element).closest("a, button, input")) onEdit(lineAt(e.target as Element)); })}>
          <Markdown text={shown} ctx={ctx} lines />
        </div>
      )}
      <div className="note-text-bar">
        {onEdit && <button onClick={() => onEdit()} title="Write in the Text view (Ctrl+Shift+E)" data-testid="edit-text">{empty ? "✎ Write" : "✎ Edit"}</button>}
        {!empty && long && <button className="linkish" aria-expanded={all} onClick={() => setAll(!all)} data-testid="text-more">{all ? "Show less" : "Show all"}</button>}
      </div>
    </div>
  );
}
