import { useEffect, useRef, useState } from "react";
import { EditorView, basicSetup } from "codemirror";
import { Decoration, keymap, WidgetType, type DecorationSet } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import { Annotation, StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { dataviewBlocks } from "@worldbuilder/core";

interface Props {
  path: string;
  /** The body as it is on disk right now. */
  body: string;
  /** Save `text` to `path`, edited starting from `base`. Resolves "conflict" if the file's body is no longer `base`. */
  onSave: (path: string, text: string, base: string) => Promise<"ok" | "conflict" | "error">;
  /** Render a ```dataview block's results (shown under the block). */
  dataview?: (query: string, js: boolean) => HTMLElement;
  /** Changes when the vault does: results are recomputed. */
  dataviewVersion?: number;
}

type DvRender = (query: string, js: boolean) => HTMLElement;
const refreshDv = StateEffect.define<null>();

class DvWidget extends WidgetType {
  // fields assigned in the constructor (no parameter properties under Node's type stripping)
  query: string; js: boolean; stamp: number; render: { current: DvRender | undefined };
  constructor(query: string, js: boolean, stamp: number, render: { current: DvRender | undefined }) {
    super(); this.query = query; this.js = js; this.stamp = stamp; this.render = render;
  }
  eq(o: DvWidget) { return o.query === this.query && o.js === this.js && o.stamp === this.stamp; }
  toDOM() {
    const r = this.render.current;
    const el = r ? r(this.query, this.js) : document.createElement("div");
    el.classList.add("cm-dv");
    el.addEventListener("mousedown", (e) => e.stopPropagation());
    return el;
  }
  ignoreEvent() { return true; }
}

/** Results of each ```dataview block, under its closing fence. */
function dataviewField(render: { current: DvRender | undefined }): Extension {
  let stamp = 0;
  const build = (state: EditorState): DecorationSet => {
    const text = state.doc.toString();
    const blocks = dataviewBlocks(text);
    if (!blocks.length || !render.current) return Decoration.none;
    return Decoration.set(blocks.map((b) => {
      const line = state.doc.line(Math.min(state.doc.lines, b.to + 1));
      return Decoration.widget({ widget: new DvWidget(b.query, b.js, stamp, render), block: true, side: 1 }).range(line.to);
    }));
  };
  return StateField.define<DecorationSet>({
    create: build,
    update(deco, tr) {
      if (tr.effects.some((e) => e.is(refreshDv))) { stamp++; return build(tr.state); }
      return tr.docChanged ? build(tr.state) : deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}

const SAVE_DELAY = 1000;

/**
 * The note text. Autosaves a second after typing stops. If the file changes elsewhere while there
 * are unsaved edits, nothing is overwritten: the user picks which version to keep.
 */
export function BodyEditor({ path, body, onSave, dataview, dataviewVersion }: Props) {
  const dvRender = useRef<DvRender | undefined>(dataview);
  dvRender.current = dataview;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const base = useRef(body);           // disk body the current edits started from
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef<Promise<unknown> | null>(null);
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const [conflict, setConflict] = useState<string | null>(null);   // the other version's body
  const [state, setState] = useState<"saved" | "editing" | "saving">("saved");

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
        basicSetup,
        markdown(),
        EditorView.lineWrapping,
        dataviewField(dvRender),
        keymap.of([{ key: "Mod-s", preventDefault: true, run: () => { void saveNow.current(); return true; } }]),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged || u.transactions.every((t) => t.annotation(fromDisk))) return;
          dirty.current = true;
          setState("editing");
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => void saveNow.current(), SAVE_DELAY);
        }),
      ],
    });
    view.current = v;
    return () => {
      // leaving the note: save what's pending first
      if (dirty.current) void saveNow.current();
      v.destroy();
      view.current = null;
    };
  }, [path]);

  // the vault changed: query results may have too
  useEffect(() => { view.current?.dispatch({ effects: refreshDv.of(null) }); }, [dataviewVersion]);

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

  return (
    <div className="body-editor">
      {conflict !== null && (
        <div className="banner warn" role="alert">
          This note was changed in another app while you were typing.
          <button onClick={keepMine}>Keep my text</button>
          <button onClick={takeTheirs}>Use the other version</button>
        </div>
      )}
      <div className="editor-state" data-state={state}>{state === "saved" ? "Saved" : state === "saving" ? "Saving…" : "Editing"}</div>
      <div ref={host} className="cm-host" data-testid="body-editor" />
    </div>
  );
}

const fromDisk = Annotation.define<boolean>();

function replaceDoc(v: EditorView, text: string) {
  const sel = v.state.selection.main;
  const head = Math.min(sel.head, text.length);
  v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, selection: { anchor: head }, annotations: fromDisk.of(true) });
}
