/** A note's title that renames the note: click it (or press F2 or Enter on it), type, Enter. Escape keeps the old name. */
import { useRef, useState } from "react";

/** Rename a note; false if it couldn't be, so the field stays open. */
export type RenameFn = (path: string, name: string) => Promise<boolean>;

/** The field itself, also used in the Explorer. `onDone` says whether the keyboard ended it (then focus should go back). */
export function RenameField({ path, title, onRename, onDone, className }: { path: string; title: string; onRename: RenameFn; onDone: (byKey: boolean) => void; className?: string }) {
  const [v, setV] = useState(title);
  const ended = useRef(false);
  const save = async (byKey: boolean) => {
    if (ended.current) return;
    ended.current = true;
    if (v.trim() === title || (!byKey && !v.trim())) { onDone(byKey); return; }
    // clicked away with a name that can't be used: the status bar says why, and the old name stays
    if (await onRename(path, v.trim()) || !byKey) onDone(byKey);
    else ended.current = false;
  };
  return (
    <input className={className} value={v} aria-label="New name" data-testid="note-rename" autoFocus spellCheck={false}
      onFocus={(e) => e.currentTarget.select()} onChange={(e) => setV(e.target.value)} onBlur={() => void save(false)}
      onKeyDown={(e) => {
        e.stopPropagation();   // not the map's or the list's keys
        if (e.key === "Enter") { e.preventDefault(); void save(true); }
        else if (e.key === "Escape") { e.preventDefault(); ended.current = true; onDone(true); }
      }} />
  );
}

/** Give it the note's path as its key, so it closes when another note shows. */
export function NoteTitle({ path, title, onRename }: { path: string; title: string; onRename?: RenameFn }) {
  const [editing, setEditing] = useState(false);
  if (!onRename) return <h2>{title}</h2>;
  if (editing) return <h2><RenameField className="title-input" path={path} title={title} onRename={onRename} onDone={() => setEditing(false)} /></h2>;
  return (
    <h2>
      <button className="title-button" title="Click to rename (links to it are updated)" data-testid="note-title" onClick={() => setEditing(true)}
        onKeyDown={(e) => { if (e.key === "F2") { e.preventDefault(); e.stopPropagation(); setEditing(true); } }}>{title}</button>
    </h2>
  );
}
