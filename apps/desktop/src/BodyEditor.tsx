import { useEffect, useRef } from "react";
import { EditorView, basicSetup } from "codemirror";
import { Decoration, WidgetType, type DecorationSet } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import { StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { dataviewBlocks } from "@worldbuilder/core";
import { saveLabel, useNoteEditor, type SaveFn } from "./write/useNoteEditor.ts";

interface Props {
  path: string;
  /** The body as it is on disk right now. */
  body: string;
  /** Save `text` to `path`, edited starting from `base`. Resolves "conflict" if the file's body is no longer `base`. */
  onSave: SaveFn;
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

/**
 * The note text in the note panel. Autosaves a second after typing stops. If the file changes
 * elsewhere while there are unsaved edits, nothing is overwritten: the user picks which version to keep.
 */
export function BodyEditor({ path, body, onSave, dataview, dataviewVersion }: Props) {
  const dvRender = useRef<DvRender | undefined>(dataview);
  dvRender.current = dataview;
  const { host, view, state, conflict, keepMine, takeTheirs } = useNoteEditor({
    path, body, onSave,
    extensions: () => [basicSetup, markdown(), EditorView.lineWrapping, dataviewField(dvRender)],
  });

  // the vault changed: query results may have too
  useEffect(() => { view.current?.dispatch({ effects: refreshDv.of(null) }); }, [dataviewVersion]);   // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="body-editor">
      {conflict !== null && (
        <div className="banner warn" role="alert">
          This note was changed in another app while you were typing.
          <button onClick={() => void keepMine()}>Keep my text</button>
          <button onClick={takeTheirs}>Use the other version</button>
        </div>
      )}
      <div className="editor-state" data-state={state}>{saveLabel(state)}</div>
      <div ref={host} className="cm-host" data-testid="body-editor" />
    </div>
  );
}
