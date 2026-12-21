# Phase 9b report: Toolbar and insert menu

Date: 2026-12-21. Scope (from [TEXT-EDITOR.md §11](TEXT-EDITOR.md#11-phasing)):
- Inline and block commands as pure core transforms, with CodeMirror adapters.
- The keymap.
- The toolbar, with pressed state and overflow.
- The `/` insert menu: callouts, secret block, GM comment, Dataview, template, world date and footnote.
- Editor undo and redo buttons.

*Done when:*
- Every toolbar command toggles cleanly on a selection, on a bare cursor and across several lines, with core tests for each transform.
- A secret block inserted in *Battle of Greyford* with the reveal session picked from the list reads `> [!secret] Revealed in [[Session 4]]`, and shows as *Revealed in Session 4* in the preview.
- Ctrl+Z in the editor undoes one command, not a whole autosave.

**All pass** in the web build with the sample world (see "Checked" below). The native window was not run.

## What was built

### Core (`packages/core/src/format.ts`)

Each transform takes the body and a selection, and returns the changes plus the new selection. The desktop app makes one transaction from that; tests apply it with `applyFormat`.

| Function | Does |
|---|---|
| `toggleInline(text, from, to, mark)` | Bold, italic, strikethrough, highlight, inline code and `%% %%`. Unwraps when the selection is inside or around a span of the mark, otherwise wraps. Spaces at the ends of a selection stay outside the marks. A bare cursor acts on its word, or inserts an empty pair (pressing again removes the pair). Over several lines it wraps each line, skipping list markers and blank lines, and unwraps only if every line is already marked. Italic is told apart from bold, nests inside it, and `_x_` counts as italic. |
| `setBlock(text, from, to, kind)` | Headings 0–6, bulleted, numbered, task and quote on every covered line. A format every line already has is taken away. Headings replace list markers. Numbering carries on from a numbered item just above. On tasks, the task command ticks them, or unticks them if all are ticked. Indentation is kept, and a selection that ends at the start of a line leaves that line out. |
| `formatAt(text, pos)` | The marks, heading level, list kind, tick, quote and callout type at the cursor, for the toolbar's pressed state. |
| `insertBlock`, `wrapCallout`, `wrapSecret`, `wrapCodeBlock`, `insertTable`, `insertRule`, `insertDataview` | Blocks on lines of their own, with a blank line between them and text around them. This avoids a `---` turning the line above into a heading, and a quote taking in the next paragraph. Callouts and code blocks wrap the covered lines. A fence is made longer than any backtick run inside it. |
| `toggleWikiLink`, `insertExternalLink`, `pasteLink` | `[[ ]]` and `![[ ]]` around the selection, or the link's shown text when the cursor is inside one. `[text](url)` with *url* selected. Pasting a URL over selected text writes a link. |
| `insertFootnote`, `nextFootnote` | `[^n]` at the cursor and `[^n]: ` at the end of the note, using the next free number. |
| `fillTemplate(tpl, vars)` | `{{title}}`, `{{date}}`, `{{world-date}}` and the rest, plus `<% tp.file.title %>`. Unknown names are left as written. App.tsx's *New note* now uses it too. |

### Editor (`apps/desktop/src/write`)

| Module | Contents |
|---|---|
| `formatting.ts` | `runFormat` / `formatTr` dispatch a transform as one transaction with `isolateHistory`, so it is its own undo step. `formatKeymap()` holds the Appendix B shortcuts at high precedence, ahead of CodeMirror's own Ctrl+I, Ctrl+L and Ctrl+Shift+K. Tab and Shift+Tab indent list items. `pasteLinks` handles URL pastes. |
| `inserts.ts` | The insert entries in seven sections: Blocks, Callouts, Secrets, Insert, Text, Templates and Images. Secrets lists a GM-only block and one *revealed in* entry per session, newest first. Templates come from the vault's templates folder, and Images from the vault's image files. `matchEntry` is the filter: every typed word must start a word of the entry. `slashMenu` is a CodeMirror completion source for `/` at the start of an empty line. `applyEntry` replaces the typed `/query` and inserts in one step. |
| `Toolbar.tsx` | Groups for Text, Blocks (with a heading select and Callout ▾), Insert (Image ▾, + and the rest) and History. Buttons don't take focus, so the selection stays. Groups that don't fit fold into ⋯, which opens the insert menu. `InsertMenu` is the + popover: a filter box with keyboard navigation over the same entries. |
| `TextView.tsx` | Mounts the toolbar above the split (hidden in Preview only), and adds the keymap, the `/` menu and URL paste to the editor. It tracks the pressed state and undo depth on each selection change, and takes `worldDate` from App. |

`@codemirror/autocomplete` and `@codemirror/search` are now direct dependencies (§9.4).

## Checked

- **Core:** 17 new tests in `phase9b.test.ts`, covering each transform on a selection, a bare cursor and several lines. `npm test`: 138 tests, 138 pass. `tsc` is clean for core and desktop.
- **Web build at 1600 × 900, *Battle of Greyford*:**
  - Bold from the toolbar on a bare cursor wrapped the word and showed as pressed. Pressing again removed it, and focus stayed in the editor.
  - Ctrl+I on a paragraph, then Ctrl+2. Ctrl+Z undid the heading, and a second Ctrl+Z undid the italics.
  - Selecting a line, then Callout ▾ → *Secret, revealed in Session 4*, wrote `> [!secret] Revealed in [[Session 4]]` around it. The preview showed *Revealed in Session 4* with the *GM only until Session 4* badge.
  - The `/` menu: typing `/sec` listed the secrets, and Esc closed it with `/sec` left as typed. `/tab` then Enter inserted a 3 × 3 table with *Column 1* selected, and it rendered.
  - `/templ s` then Enter inserted the Session template, with the note's title and the world date filled in.
  - Footnote from the + menu added `[^1]` and the definition, with the cursor on the definition. It rendered in the preview.
  - Ctrl+L ticked a task, and Tab indented it. Pasting a URL over "battle view" wrote `[battle view](https://example.org/battle)`.
  - The + menu listed all seven sections, including the world date, both templates and both images.
- **Overflow:** at 1024 px, Insert and History folded behind ⋯. With the toolbar narrowed to 600 px two groups showed, and at its full 880 px all four showed.
- No console errors. The sample note was restored from git after testing, and the editor reloaded it.

## Deviations and notes

- **Link to note** (Ctrl+K) wraps the selection in `[[ ]]`, or puts the cursor in an empty one. Picking the note from a list comes with 9c's autocompletion.
- **World date** inserts the time cursor's date as text. The second entry in the design, a link to a note dated that day, isn't built.
- **Image** lists the vault's images for `![[name]]`. Picking a file from disk to copy in waits for 9e (§8.6).
- **The + menu** is a popover with its own filter box, not CodeMirror's completion list. It acts on the current selection, so callouts and secrets can wrap selected text. The `/` menu works on an empty line, as designed.
- **Section order:** both menus list Blocks first, then Callouts, Secrets, Insert, Text, Templates and Images. Inline marks are in the menus mainly for the ⋯ overflow.
- **Fast Enter after typing in the `/` menu:** CodeMirror updates the list about 100 ms after a keystroke. An Enter pressed sooner can go to the editor as a new line, and the menu stays open. This was seen with automated typing.
- **Pressed state** is based on the cursor's line. A mark that spans lines, or `***bold italic***`, isn't shown as pressed.
- **Formatting adapters** have no unit tests, as the desktop app has no test runner. Their rules live in core and are tested there.
- **The note panel's editor** keeps the plain editor, without the toolbar or keymap.
