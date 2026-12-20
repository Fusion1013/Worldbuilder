# Phase 9a report: View shell, split and preview

Date: 2026-12-20. Scope (from [TEXT-EDITOR.md §11](TEXT-EDITOR.md#11-phasing)):
- The Text button and `viewMode: "text"`.
- `useNoteEditor` extracted from BodyEditor, with BodyEditor rebuilt on it.
- TextView: note header, empty state, Split / Source / Preview and the divider.
- `markdown/render.tsx` moved out of ReadNote and extended, with `data-line` ranges.
- A live preview from unsaved text, scroll sync and click to source.
- The write sidebar with Properties and Links.
- Entering the view ends edit mode, and the player window doesn't follow it.

*Done when:*
- Opening *Greyford* in the Text view shows source and formatted text side by side.
- Typing updates the preview within 200 ms and autosaves within 2 s as one undo step.
- Editing the file outside the app while typing shows the conflict banner.
- Clicking a paragraph in the preview puts the cursor on it.
- The note panel's editor behaves exactly as before, and the player view renders as before.

**All pass** in the web build with the sample world (see "Checked" below). The native window was not run.

## What was built

### Core (`packages/core`)

| Module | Contents |
|---|---|
| `markdown.ts` | `wordCount(body)`: words a reader reads. Fenced code, inline code, `%% comments %%`, HTML comments, URLs and block ids don't count. A link counts as the text it shows (`[[target\|shown]]`, `[shown](url)`). |

### Editor (`apps/desktop`)

| Module | Contents |
|---|---|
| `write/useNoteEditor.ts` | **The editor core, extracted from BodyEditor**: one CodeMirror view per note path, autosave 1 s after typing stops, Ctrl+S, the `fromDisk` annotation, conflict detection with *Keep my text* / *Use the other version*. It takes the extensions to use and an `onChange` callback that also fires when the disk version is loaded. |
| `BodyEditor.tsx` | Now a thin wrapper around the hook plus the Dataview widgets. Its behaviour and `data-testid="body-editor"` are unchanged. |
| `markdown/render.tsx` | **The shared renderer**, moved from `player/ReadNote.tsx`. It parses top-level blocks with their line ranges (`parseBlocks`), then renders React elements, never HTML. New: tables (alignment, escaped `\|`), nested lists and tasks, foldable callouts (`[!tip]-` / `+`), footnotes gathered at the end, `%%` comments (block and inline), note embeds (`![[Note]]`, `![[Note#Heading]]`, two levels deep), image sizes (`![[x.png\|300]]`), Markdown images, strikethrough, tags, escapes and hidden block ids. Single newlines are line breaks, as in Obsidian. In GM mode, comments are shown dimmed and secret callouts get a *GM only* / *GM only until Session N* badge. `<Markdown lines>` wraps each top-level block in `data-line="a-b"` and marks the block holding the cursor. Blocks are memoised by their source. |
| `write/TextView.tsx` | **The Text view**: note header (title, type, GM badge, path, save state, word count, Show on map, Delete), the conflict banner, the Source / Split / Preview switch (Ctrl+E cycles), a draggable divider (20–80 %), and stacking (source above preview) when the main area is under 640 px. The source pane has spellcheck on and a 76-character measure. The preview follows the editor's text 150 ms after each change. Clicking a preview block moves the cursor there, and double-clicking selects it. There is also an empty state with *New note…* and *Go to…*. |
| `write/scrollsync.ts` | **Scroll sync**: each preview block gives two anchors (top and bottom) as pairs of scroll positions, interpolated piecewise in either direction. The pane the user last pointed, scrolled, clicked or typed in drives the other, so the two never fight. |
| `write/WriteSidebar.tsx` | PropertiesForm and Links for the note in the editor. There is no body editor here, so a note has only one editor at a time. |
| `NotePanel.tsx` | The Links / Backlinks section is now `NoteLinks`, shared with the write sidebar. |
| `player/ReadNote.tsx` | Uses the shared renderer (`headingShift: 1`), so players get tables, footnotes and the rest too. |
| `Explorer.tsx` | Double-clicking a note opens it in the Text view. |
| `App.tsx` | `viewMode` gains `"text"` and a **Text** button (`data-testid="view-text"`). Ctrl+Shift+E toggles between the Text view and the last other view. Entering the view ends edit mode, and with nothing selected it reopens the last note written in (`wb.textNote:<root>`). Layout preferences are kept per vault (`wb.text:<root>`). The player window keeps following the last map or timeline view. While previewing as a player, the Text view shows the player's reading view and the sidebar says nothing can be edited. |

## Checked

In the web build with the Erathis sample world, at 1024 × 768 and 1600 × 900:

- *Battle of Greyford* in the Text view: source and preview side by side at 1600 px, stacked at 1024 px. The properties and links are in the sidebar.
- Typing a line with `~~struck~~`, `==marked==` and `[[Greyford]]`: the preview showed it in under 400 ms. The state went *Editing → Saved* within 2 s, and Undo read *Edit text of Battle of Greyford*.
- A block with a table, a footnote, two secret callouts (one revealed in Session 4), a folded callout, a comment, nested tasks, a tag and `![[Fight at the Mill]]` all rendered. Scrolling the preview to the end brought the source along.
- Clicking *Nobody knows about this.* in the preview put the cursor on line 25 and marked block 25–26. Ctrl+E cycled Split → Source → Preview → Split.
- Appending to the file on disk while edits were pending showed the conflict banner. *Use the other version* loaded the disk text into the editor and the preview. A disk change with no pending edits just reloaded.
- Ctrl+Shift+E went back to the Map view. The note panel's editor held the same text.
- Preview as player (as of Session 5) in the Text view: the unrevealed secret block was gone, and the revealed one was shown.
- No console errors. 121 core tests pass, and `tsc` is clean for core and desktop.

The sample note was restored with git afterwards.

## Left out, or different from the design

- **The minimap** is 9d. The sidebar has no placeholder for it, rather than an empty box.
- **The other note-panel sections** (Timeline, Shape, Players, battle button) aren't in the write sidebar yet (§4.3 item 5). Show on map and Delete are in the note header. The rest is one click away in the Map view.
- **Stacking threshold**: 640 px rather than the 900 px first written in the design (now corrected). At 900 px, a 1600 px window with both sidebars stacked.
- **Dataview widgets in the source pane** are off in the Text view (the preview shows the results). The View-menu switch for them comes with 9e.
- **Line breaks**: the player view now shows single newlines as line breaks, as Obsidian does. Before, it joined them into one line. This is the only intended change to how existing notes look for players.
- **Renderer tests**: the renderer lives in the desktop app, which has no test runner. It was checked in the browser only. Moving `parseBlocks` and `tableCells` into core would let node test them.
