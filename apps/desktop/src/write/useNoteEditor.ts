import { useEffect, useRef, useState } from "react";
import { EditorView } from "codemirror";
import { Annotation, type Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";

export type SaveResult = "ok" | "conflict" | "error";
export type SaveFn = (path: string, text: string, base: string) => Promise<SaveResult>;
export type EditorSaveState = "saved" | "editing" | "saving";

export interface NoteEditorOptions {
  path: string;
  /** The body as it is on disk right now. */
  body: string;
  /** Save `text` to `path`, edited starting from `base`. Resolves "conflict" if the file's body is no longer `base`. */
  onSave: SaveFn;
  /** Extra extensions, read when the editor for a note is made (not on every render). */
  extensions: () => Extension[];
  /** Called with the editor's text after every change (typing, undo, or the file changing on disk). */
  onChange?: (text: string) => void;
}

const SAVE_DELAY = 1000;

/** Every open editor's "save what's unsaved"; resolves false if it couldn't be saved. */
const open = new Set<() => Promise<boolean>>();
/** Save all unsaved typing now, before something that needs the notes as they are (renaming). */
export async function flushEdits(): Promise<boolean> {
  let ok = true;
  for (const f of [...open]) ok = (await f()) && ok;
  return ok;
}

/** Marks a transaction that loads the disk version: it isn't an edit and isn't saved back. */
export const fromDisk = Annotation.define<boolean>();

/**
 * One CodeMirror editor per note, shared by the note panel and the Text view. Autosaves a second
 * after typing stops, and Ctrl+S saves now. If the file changes elsewhere while there are unsaved
 * edits, nothing is overwritten: `conflict` holds the other version until the user picks one.
 */
export function useNoteEditor({ path, body, onSave, extensions, onChange }: NoteEditorOptions) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const base = useRef(body);           // disk body the current edits started from
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef<Promise<unknown> | null>(null);
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const extRef = useRef(extensions);
  extRef.current = extensions;
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const [conflict, setConflict] = useState<string | null>(null);   // the other version's body
  const [state, setState] = useState<EditorSaveState>("saved");

  const currentPath = useRef(path);
  const save = async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const v = view.current;
    if (!v || !dirty.current) return;
    const forPath = currentPath.current;
    const text = v.state.doc.toString();
    setState("saving");
    const p = saveRef.current(forPath, text, base.current);
    saving.current = p;
    const r = await p;
    if (currentPath.current !== forPath) return;   // the user moved on to another note meanwhile
    saving.current = null;
    if (r === "ok") {
      base.current = text;
      dirty.current = v.state.doc.toString() !== text;
      setState(dirty.current ? "editing" : "saved");
    } else {
      setState("editing");
    }
  };
  const saveNow = useRef(save);
  saveNow.current = save;
  useEffect(() => {
    const flush = async () => { if (saving.current) await saving.current; await saveNow.current(); return !dirty.current; };
    open.add(flush);
    return () => { open.delete(flush); };
  }, []);

  // one editor per note
  useEffect(() => {
    currentPath.current = path;
    base.current = body;
    dirty.current = false;
    saving.current = null;
    setConflict(null);
    setState("saved");
    const v = new EditorView({
      parent: host.current!,
      doc: body,
      extensions: [
        ...extRef.current(),
        keymap.of([{ key: "Mod-s", preventDefault: true, run: () => { void saveNow.current(); return true; } }]),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged) return;
          changeRef.current?.(u.state.doc.toString());
          if (u.transactions.every((t) => t.annotation(fromDisk))) return;
          dirty.current = true;
          setState("editing");
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => void saveNow.current(), SAVE_DELAY);
        }),
      ],
    });
    view.current = v;
    changeRef.current?.(body);
    return () => {
      // leaving the note: save what's pending first
      if (dirty.current) void saveNow.current();
      v.destroy();
      view.current = null;
    };
  }, [path]);   // eslint-disable-line react-hooks/exhaustive-deps

  // the file changed on disk (Obsidian, undo, sync...)
  useEffect(() => {
    const v = view.current;
    if (!v || body === base.current) return;
    if (!dirty.current && !saving.current) {
      replaceDoc(v, body);
      base.current = body;
      setConflict(null);
    } else if (!saving.current) {
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
      setConflict(body);
    }
  }, [body]);

  const keepMine = async () => {
    if (conflict === null) return;
    base.current = conflict;   // overwrite their version
    setConflict(null);
    dirty.current = true;
    await save();
  };
  const takeTheirs = () => {
    const v = view.current;
    if (!v || conflict === null) return;
    replaceDoc(v, conflict);
    base.current = conflict;
    dirty.current = false;
    setConflict(null);
    setState("saved");
  };

  return { host, view, state, conflict, keepMine, takeTheirs, saveNow: () => saveNow.current() };
}

function replaceDoc(v: EditorView, text: string) {
  const sel = v.state.selection.main;
  const head = Math.min(sel.head, text.length);
  v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, selection: { anchor: head }, annotations: fromDisk.of(true) });
}

/** The save state as a word, for the label above an editor. */
export function saveLabel(s: EditorSaveState) { return s === "saved" ? "Saved" : s === "saving" ? "Saving…" : "Editing"; }
