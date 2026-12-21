/**
 * Focus mode's dimming (TEXT-EDITOR.md §8.10): every line outside the paragraph the cursor is in
 * is faded. A paragraph is a run of non-blank lines.
 */
import { RangeSetBuilder } from "@codemirror/state";
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";

const dim = Decoration.line({ class: "cm-focus-dim" });

function build(view: EditorView): DecorationSet {
  const doc = view.state.doc;
  const cur = doc.lineAt(view.state.selection.main.head).number;
  let a = cur, b = cur;
  if (doc.line(cur).text.trim()) {
    while (a > 1 && doc.line(a - 1).text.trim()) a--;
    while (b < doc.lines && doc.line(b + 1).text.trim()) b++;
  }
  const out = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const ln = doc.lineAt(pos);
      if (ln.number < a || ln.number > b) out.add(ln.from, ln.from, dim);
      pos = ln.to + 1;
    }
  }
  return out.finish();
}

export const focusDim = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = build(view); }
  update(u: ViewUpdate) { if (u.docChanged || u.selectionSet || u.viewportChanged) this.decorations = build(u.view); }
}, { decorations: (v) => v.decorations });
