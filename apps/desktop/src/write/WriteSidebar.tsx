/**
 * The sidebar beside the Text view (TEXT-EDITOR.md §4.3): the minimap, the note's properties and links. The
 * note's text isn't here: the Text view is the editor, so the note has one editor at a time.
 */
import type { ReactNode } from "react";
import type { Cursor, Mutation, Vault } from "@worldbuilder/core";
import { PropertiesForm } from "../PropertiesForm.tsx";
import { NoteLinks } from "../NotePanel.tsx";

interface Props {
  vault: Vault;
  version: number;
  path: string | null;
  cursor: Cursor;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  mapSpace: string;
  onOpen: (path: string) => void;
  onSetProperty: (path: string, key: string, value: unknown) => void;
  onDeleteProperty: (path: string, key: string) => void;
  ranges?: string[];
  onRanges?: (paths: string[]) => void;
  /** The minimap, at the top (TEXT-EDITOR.md §7). */
  minimap?: ReactNode;
}

export function WriteSidebar(p: Props) {
  const note = p.path ? p.vault.get(p.path) : undefined;
  if (!note) return <aside className="note-panel write-sidebar">{p.minimap}<div className="empty">Pick a note in the list to see its properties.</div></aside>;
  return (
    <aside className="note-panel write-sidebar" data-testid="write-sidebar">
      {p.minimap}
      <PropertiesForm vault={p.vault} version={p.version} note={note} cursor={p.cursor} run={p.run} mapSpace={p.mapSpace} ranges={p.ranges} onRanges={p.onRanges}
        onSet={(k, v) => p.onSetProperty(note.path, k, v)} onDelete={(k) => p.onDeleteProperty(note.path, k)} />
      <NoteLinks vault={p.vault} note={note} onOpen={p.onOpen} />
    </aside>
  );
}
