/**
 * CodeMirror adapters for core's formatting transforms (TEXT-EDITOR.md §5.1, D-T8): each command
 * runs a transform on the note text and the main selection and dispatches the result as one
 * transaction, its own undo step in the editor's history.
 */
import { Prec, type EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { indentLess, indentMore, isolateHistory } from "@codemirror/commands";
import {
  insertExternalLink, pasteLink, setBlock, toggleInline, toggleWikiLink, wrapCodeBlock,
  type BlockKind, type FormatResult, type InlineMark,
} from "@worldbuilder/core";

export type Transform = (text: string, from: number, to: number) => FormatResult | null;

/** Run a transform on the editor's main selection. */
export function runFormat(view: EditorView, f: Transform): boolean {
  const r = formatTr(view.state, f);
  if (!r) return false;
  view.dispatch(r);
  return true;
}

/** The transaction a transform makes, or null when it does nothing. */
export function formatTr(state: EditorState, f: Transform) {
  const { from, to } = state.selection.main;
  const r = f(state.doc.toString(), from, to);
  if (!r) return null;
  return {
    changes: r.changes,
    selection: { anchor: r.anchor, head: r.head },
    scrollIntoView: true,
    userEvent: "input.format",
    annotations: isolateHistory.of("full"),
  };
}

export const inline = (mark: InlineMark): Transform => (t, a, b) => toggleInline(t, a, b, mark);
export const block = (kind: BlockKind): Transform => (t, a, b) => setBlock(t, a, b, kind);

const cmd = (f: Transform) => (v: EditorView) => runFormat(v, f);

/** Is the cursor on a list item (Tab indents those rather than inserting a tab)? */
const onList = (v: EditorView) => /^\s*(?:>\s?)*\s*(?:[-*+]|\d+[.)])\s/.test(v.state.doc.lineAt(v.state.selection.main.head).text);

/** The Text view's keymap (TEXT-EDITOR.md Appendix B), ahead of CodeMirror's own bindings. */
export function formatKeymap(): Extension {
  const headings = [0, 1, 2, 3, 4, 5, 6].map((n) => ({ key: `Mod-${n}`, run: cmd(block({ heading: n })), preventDefault: true }));
  return Prec.high(keymap.of([
    { key: "Mod-b", run: cmd(inline("**")) },
    { key: "Mod-i", run: cmd(inline("*")) },
    { key: "Shift-Mod-x", run: cmd(inline("~~")) },
    { key: "Shift-Mod-h", run: cmd(inline("==")) },
    { key: "Mod-`", run: cmd(inline("`")) },
    ...headings,
    { key: "Shift-Mod-8", run: cmd(block("bullet")) },
    { key: "Shift-Mod-7", run: cmd(block("number")) },
    { key: "Mod-l", run: cmd(block("task")) },
    { key: "Shift-Mod-.", run: cmd(block("quote")) },
    { key: "Mod-k", run: cmd((t, a, b) => toggleWikiLink(t, a, b)) },
    { key: "Shift-Mod-k", run: cmd(insertExternalLink) },
    { key: "Shift-Mod-`", run: cmd((t, a, b) => wrapCodeBlock(t, a, b)) },
    { key: "Tab", run: (v) => onList(v) && indentMore(v) },
    { key: "Shift-Tab", run: (v) => onList(v) && indentLess(v) },
  ]));
}

/** Pasting a URL over selected text writes a Markdown link. */
export const pasteLinks: Extension = EditorView.domEventHandlers({
  paste(e, view) {
    const url = e.clipboardData?.getData("text/plain") ?? "";
    const { from, to } = view.state.selection.main;
    const r = pasteLink(view.state.doc.toString(), from, to, url);
    if (!r) return false;
    e.preventDefault();
    view.dispatch({ changes: r.changes, selection: { anchor: r.anchor }, userEvent: "input.paste", scrollIntoView: true });
    return true;
  },
});
