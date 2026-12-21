---
title: Worldbuilder — Text View
status: draft
version: 0.1
date: 2026-12-20
tags: [design, worldbuilder, editor, markdown]
---

# Worldbuilder — Text View

> **Companion to [DESIGN.md](DESIGN.md) (§5.3 Editor) and [MAP-EDITOR.md](MAP-EDITOR.md).** This document designs a proposed Phase 9: a view for writing notes. Today a note's text is edited in a small CodeMirror box inside the note panel, below the properties form. That works for a line or two but not for writing a chapter of history or a city guide. The Text view has four headline features:
> 1. **A split text editor** in the main area: the raw Markdown on the left and the formatted note on the right, kept in step as you type and scroll.
> 2. **A formatting toolbar** with shortcuts and a `/` insert menu for headings, lists, callouts, secret blocks, tables, embeds and Dataview blocks.
> 3. **Link autocompletion**: type `[[` and pick a note by name or alias, then a heading or block if you want one. A link to a note that doesn't exist yet can create it.
> 4. **A minimap** at the top of the sidebar. It shows the map you are viewing, and clicking a marker or region opens that note in the editor. The note's properties stay below it.
>
> [§8](#8-further-features) adds features the request didn't name but the view needs to be useful: scroll sync and click-to-source, hover previews, an outline, backlinks and unlinked mentions, a player preview, pasting images, open-note tabs, focus mode and more.

---

## 1. Goals and principles

### 1.1 Goals

- **T1. Writing is a first-class activity.** A GM can spend an hour writing in Worldbuilder without wanting to switch to Obsidian. The editor gets most of the screen, a readable line width and a toolbar for the common formatting.
- **T2. See what you write.** The formatted note is always next to the source and always current, including text that isn't saved yet.
- **T3. Linking costs nothing.** Linking a place, person or event takes three or four keystrokes and never needs the exact file name. Links to missing notes stand out and can become notes in one step.
- **T4. The world stays in view.** While writing about Greyford, the map shows where Greyford is, and the places the note mentions are marked. Clicking another place opens it, the same as on the full map.
- **T5. Secrets stay visible as secrets.** GM-only text is marked in both panes, and the writer can check at any time what players would see.
- **T6. Nothing new to learn twice.** The same note, the same properties form, the same autosave, conflict banner and undo history as the note panel. Shortcuts match Obsidian where Obsidian has one.

### 1.2 Principles carried over

| Principle | What it means here |
|---|---|
| The vault is the database (DESIGN.md §1) | The editor writes the note body with the existing `setBody` mutation. There is no draft store and no hidden editor state on disk. |
| Round-trip safe files (DESIGN.md §5.1) | Toolbar commands insert plain Obsidian Markdown. Nothing is reformatted unless the user asks: no rewrapping, no list renumbering, no trailing-space changes. |
| Every edit is one undo step (DESIGN.md §6.4) | Each autosave is one vault undo step, as today. Inside the editor, Ctrl+Z is the editor's own fine-grained undo ([D-T6](#12-decisions-and-alternatives)). |
| External edits win nothing silently (DESIGN.md §6.3) | The conflict banner from `BodyEditor` is reused unchanged. |
| Notes can't inject markup (ReadNote.tsx) | The preview builds React elements from Markdown. It never sets HTML from note text. |
| Secrets never leak (DESIGN.md §10) | The player window doesn't mirror the Text view, and the preview's player mode uses the same secret stripping as the player vault. |

### 1.3 Non-goals

- **WYSIWYG or Obsidian-style live preview** (formatting rendered inside the source pane). The split view comes first. Live preview is a later option ([§13](#13-open-questions)).
- **Editing frontmatter as text.** Properties stay in the typed form in the sidebar. The editor shows the body only ([D-T4](#12-decisions-and-alternatives)).
- **Renaming with link updates.** DESIGN.md §5.5 plans it, but it is its own feature. The Text view offers it when it exists.
- **Real-time collaboration, comments and tracked changes.**
- **Executing DataviewJS or Templater.** They stay as they are today: shown as code, or left untouched.

---

## 2. Writing today

### 2.1 What exists

| Area | Today | Where |
|---|---|---|
| Editor | CodeMirror 6 with `basicSetup`, Markdown highlighting and line wrapping. Autosaves 1 s after typing stops. Ctrl+S saves now. One editor per note path. | [BodyEditor.tsx](../apps/desktop/src/BodyEditor.tsx) |
| Conflicts | If the file changes on disk while there are unsaved edits, a banner offers *Keep my text* or *Use the other version*. | BodyEditor.tsx |
| Dataview | Results of each ```` ```dataview ```` block show as a widget under the block. | BodyEditor.tsx, [DataviewView.ts](../apps/desktop/src/DataviewView.ts) |
| Formatted view | Only for players: `blocks()` and `inline()` render headings, lists, tasks, quotes, callouts, code, wikilinks, embeds, bold, italic, code and highlights as React elements. | [player/ReadNote.tsx](../apps/desktop/src/player/ReadNote.tsx) |
| Properties | A typed form from the schema. | [PropertiesForm.tsx](../apps/desktop/src/PropertiesForm.tsx) |
| Links | Outgoing links and backlinks lists in the note panel. Wikilinks are parsed by `bodyLinks` in core. | [NotePanel.tsx](../apps/desktop/src/NotePanel.tsx), [links.ts](../packages/core/src/links.ts) |
| Finding notes | Fuzzy `quickSwitch` (titles and aliases) and `fullTextSearch` in core. | [search.ts](../packages/core/src/search.ts) |
| Views | Map, Timeline, Both, Table and Graph, as `viewMode` in the Workspace. | [App.tsx](../apps/desktop/src/App.tsx) |

### 2.2 Pain points

1. **The box is small.** The editor is capped at 55% of the window height inside a sidebar about 380 px wide, below a long properties form. Long notes need constant scrolling.
2. **No formatted view for the GM.** The only way to see a note formatted is to preview as a player, which hides the GM's own secrets.
3. **Links are typed blind.** There's no autocompletion. A misspelled `[[Greyfrod]]` shows up only as an unresolved entry in the Links list.
4. **No formatting help.** Callouts, secret blocks and Dataview queries have to be typed from memory.
5. **Writing and the map are exclusive.** With the note panel open you can see the map, but the editor is tiny. There's no way to have a big editor and a map at the same time.
6. **Images have to be copied into the vault by hand** and linked by file name.

---

## 3. Concepts and glossary

| Term | Meaning |
|---|---|
| **Text view** | The new view mode, next to Map, Timeline, Both, Table and Graph. |
| **Source pane** | The left half of the editor: CodeMirror with the raw Markdown body. |
| **Preview pane** | The right half: the formatted note, rendered from the source pane's current text (saved or not). |
| **Write sidebar** | The right-hand sidebar in the Text view: minimap, then properties, then outline and links. |
| **Minimap** | A small, read-only copy of the map view at the top of the write sidebar. |
| **Mentioned places** | Notes linked from the current body that are placed or shaped on the minimap's map. |
| **Open notes** | The notes open as tabs in the Text view, with back and forward history. |
| **Insert menu** | The menu opened by `/` at the start of a line, or by the toolbar's **+** button. |

---

## 4. Layout

### 4.1 Entering the view

A **Text** button joins the view group in the top toolbar: *Map · Timeline · Both · Table · Graph · Text*. Like the other views, the choice is remembered per vault (`wb.view:<root>`).

- With a note selected, the Text view opens it.
- With no note selected, it opens the last note edited in the Text view. If there is none, the main area shows an empty state: recent notes, *New note…*, and *Ctrl+O to open a note*.
- Selecting a note anywhere (the Explorer, the quick switcher, the minimap, a link) opens it in the editor.
- Double-clicking a note in the Explorer from any other view opens the Text view on it. Ctrl+Shift+E toggles between the Text view and the last other view.

Entering the Text view ends map edit mode and the inspector, the same way switching to Table does. Their state comes back when you return to the map.

### 4.2 The main area

```
┌ Explorer ┐┌────────────────────── Text view ───────────────────────┐┌ Write sidebar ┐
│          ││ [Greyford ×] [Battle of Greyford ×] [House Aldor ×]  ‹ › ││ ┌ minimap ──┐ │
│          ││ Greyford · village · Places/Greyford.md      Saved · 412 w ││ │  ·  ◉  ·  │ │
│          ││ B I S ≡ H▾ • 1. ☐ ❝ [!]▾ 🔗 🖼 ⊞ </> ─ + │ ⟲ ⟳ │ ◧ ◨ ▣ 👁 ││ └───────────┘ │
│          ││┌───────── source ─────────┐┌──────── preview ─────────┐   ││ Properties    │
│          │││# Greyford                ││ Greyford                 │   ││  type village │
│          │││A mill town on the [[Gr|  ││ A mill town on the …     │   ││  …            │
│          │││  ┌───────────────────┐   ││                          │   ││ Outline       │
│          │││  │● Greyford Field   │   ││ > GM only                │   ││ Links         │
│          │││  │● Battle of Greyf… │   ││                          │   ││ Backlinks     │
│          │││  └───────────────────┘   ││                          │   ││               │
│          ││└──────────────────────────┘└──────────────────────────┘   ││               │
└──────────┘└─────────────────────────────────────────────────────────┘└───────────────┘
```

From top to bottom:

1. **Tab strip** of open notes, with back and forward buttons ([§8.9](#89-open-notes-and-history)).
2. **Note header**: the title (click to rename, once link-safe renaming exists), the type badge, the path, a *GM only* badge for secret notes, the save state (*Saved / Editing / Saving…*, as today), and a word count.
3. **Toolbar** ([§5](#5-the-toolbar-and-insert-menu)).
4. **The split**: the source pane and the preview pane, with a draggable divider. The ratio is remembered per vault.

The toolbar's layout buttons switch between **Split** (default), **Source only** and **Preview only**. Ctrl+E cycles through them, as in Obsidian. Below 640 px of main-area width, Split becomes stacked (source above, preview below) rather than squeezing both panes.

Both panes cap their text at a readable measure (about 72 characters by default, adjustable in a small *View* menu) and centre it.

### 4.3 The sidebar

The write sidebar replaces the note panel while the Text view is on. It holds, in order:

1. **Minimap** ([§7](#7-the-minimap)). Resizable in height and collapsible.
2. **Properties**: the same `PropertiesForm`, unchanged.
3. **Outline**: the note's headings ([§8.3](#83-outline)).
4. **Links**: outgoing links and backlinks as in the note panel, plus unlinked mentions ([§8.4](#84-backlinks-and-unlinked-mentions)).
5. **Note sections that aren't text**: Timeline, Shape, Players (reveals) and the battle button, collapsed by default. They reuse the note panel's sections, so everything the note panel can do is still reachable.

Each section's collapsed state is remembered per vault. The note panel's own body editor isn't shown here, because the main area is the editor ([R1](#14-risks)).

---

## 5. The toolbar and insert menu

### 5.1 Toolbar

Commands act on the selection, or on the word or line at the cursor when nothing is selected. Inline marks **toggle**: pressing Bold inside bold text removes it. Buttons show as pressed when the cursor is inside that formatting.

| Group | Button | Shortcut | Writes |
|---|---|---|---|
| Inline | Bold | Ctrl+B | `**text**` |
| | Italic | Ctrl+I | `*text*` |
| | Strikethrough | Ctrl+Shift+X | `~~text~~` |
| | Highlight | Ctrl+Shift+H | `==text==` |
| | Inline code | Ctrl+\` | `` `text` `` |
| Block | Heading ▾ (Normal, H1–H6) | Ctrl+1 … Ctrl+6, Ctrl+0 for normal | `## ` prefix |
| | Bulleted list | Ctrl+Shift+8 | `- ` prefix |
| | Numbered list | Ctrl+Shift+7 | `1. ` prefix, numbered on insert only |
| | Task list | Ctrl+L | `- [ ] ` prefix; on a task, toggles `[x]` |
| | Quote | Ctrl+Shift+. | `> ` prefix |
| | Callout ▾ | — | `> [!note] Title` with the selection inside. The menu lists note, info, tip, warning, danger, quote, example, and **secret** ([§5.3](#53-world-specific-inserts)). |
| Insert | Link to note | Ctrl+K | `[[` + opens autocompletion. With text selected, picks a note and writes `[[Note\|text]]`. |
| | External link | Ctrl+Shift+K | `[text](url)`, with the URL selected for typing. Pasting a URL over selected text does this too. |
| | Image | — | Picks an image from the vault's attachments, or a file to copy in ([§8.6](#86-images-paste-and-drop)); writes `![[file.png]]`. |
| | Table | — | A 3 × 3 Markdown table with the header cell selected. |
| | Code block | Ctrl+Shift+\` | A fenced block. |
| | Rule | — | `---` on its own line. |
| | **+** | `/` at line start | The insert menu ([§5.2](#52-insert-menu)). |
| History | Undo, Redo | Ctrl+Z, Ctrl+Shift+Z | The editor's own undo ([D-T6](#12-decisions-and-alternatives)). |
| View | Source / Split / Preview | Ctrl+E | |
| | Player preview 👁 | Ctrl+Shift+P | Shows the preview as players see it ([§8.5](#85-player-preview)). |
| | Focus mode | F11 in the editor | [§8.10](#810-focus-mode-and-writing-comfort). |

Block commands apply to every line in the selection. Indent and outdent lists with Tab and Shift+Tab. Enter continues a list, task or quote and an empty item ends it (`@codemirror/lang-markdown`'s `insertNewlineContinueMarkup`, which `markdown()` already installs).

When the toolbar is too narrow, the rightmost groups fold into a **⋯** menu. All commands also have entries in the insert menu, so nothing is reachable only by toolbar.

### 5.2 Insert menu

Typing `/` at the start of an empty line, or pressing **+**, opens a filterable menu at the cursor. Typing narrows it (`/cal` → Callout, `/sec` → Secret block). Enter inserts, Esc closes and leaves the `/` as typed. A `/` anywhere else in a line is just a slash.

Entries: every block command above, plus:

- **Callout types**, each by name.
- **Secret block** and **GM comment** ([§5.3](#53-world-specific-inserts)).
- **Dataview query**: a ```` ```dataview ```` block with a starter `LIST FROM ""`, cursor inside.
- **Template…**: inserts one of the vault's templates at the cursor, with the same variable filling as `create` in App.tsx (`{{title}}`, `{{date}}`, `{{world-date}}` …).
- **World date**: the time cursor's date in the vault's calendar, as text (`14 Harvestmoon 1039`). A second entry inserts it as a link to the day's events if a dated note exists.
- **Footnote**: `[^1]` at the cursor and `[^1]: ` at the end of the note.
- **Embed note**: `![[` with autocompletion, for transcluding another note or one of its sections.

### 5.3 World-specific inserts

These exist because the vault already gives them meaning (DESIGN.md §10.1):

| Insert | Writes | Shown in the preview as |
|---|---|---|
| Secret block | `> [!secret]` + selection, then offers the sessions list to fill `[[Session N]]` in the title, the reveal syntax | A red-edged callout with a *GM only* badge, or *Revealed in Session 4* |
| GM comment | `%% text %%` | A dimmed, italic margin note; hidden in player preview |
| Link to the selected map place | `[[Note]]` for the note selected on the minimap | A normal link |

---

## 6. Link autocompletion

### 6.1 Triggers

Autocompletion uses `@codemirror/autocomplete` (part of `basicSetup` already; added as a direct dependency). It opens on:

| Typed | Completes | Example |
|---|---|---|
| `[[` | Notes by title and alias | `[[gre` → *Greyford*, *Greyford Field*, *Battle of Greyford* |
| `![[` | Notes and assets (images first) | `![[map` → `Erathis map.png` |
| `[[Note#` | Headings of that note | `[[Battle of Greyford#` → *Crossing at dawn*, *The flank charge* |
| `[[Note#^` | Block ids of that note (`^id` at line ends) | `[[Varn#^charter` |
| `[[Note\|` | The note's aliases as display text | `[[Queen Isra\|` → one of her aliases |
| `#` after a space | Tags already used in the vault | `#cam` → `#campaign/salt-war` |
| Ctrl+Space | Whatever the context allows | |

Accepting writes the shortest unambiguous link target (Obsidian's rule: the title, or the folder path if two notes share a title) and closes the brackets if they aren't closed yet. Accepting an alias match writes `[[Title|alias]]`, so the text reads as typed.

### 6.2 Ranking and what each row shows

Rows are ranked by `fuzzyScore` on titles and aliases (the scorer the quick switcher uses), then nudged by context. Notes that rank higher:

1. Notes on the **minimap's map**, and in the same space as the current note.
2. Notes the current note **already links** to, or that link to it.
3. Notes **opened recently** in this session.

Each row shows the type colour dot, the title, the matched alias in grey when the match came from an alias, the folder, and a *GM only* badge for secret notes. The selected row shows a one-line excerpt of the note's first paragraph in an info panel beside the list.

### 6.3 Links to notes that don't exist

The last row is always **Create "‹typed text›"** when no note matches exactly. Choosing it writes the link and opens the existing New note dialog with the name filled in. The type is guessed:

- in a property field, from the field's schema (`ruler` → person);
- otherwise, the type last used for a new note from the Text view, or the type of most notes in the current note's folder.

The note is created with the type's template, as `create` in App.tsx does today. The cursor stays in the source pane. Esc in the dialog leaves the link written but unresolved.

### 6.4 Link health while typing

- **Unresolved links** are underlined with a dashed red line in the source pane and shown as `link-missing` in the preview. Hovering offers *Create note*.
- **Ambiguous links** (two notes share a title) get a yellow underline and a quick fix listing the notes to choose from.
- **Leak warning.** A link from a note players can see to a GM-only note gets a small 🔒 marker in the gutter: players will see the link text but not the note. It's information, not an error. Linking inside a secret block doesn't warn.

---

## 7. The minimap

### 7.1 What it shows

The minimap is a small `MapView` + `MapEditor` pair in view-only mode, the same pair the battle view already uses for its overlay. It shows **the map selected in the top toolbar's Map menu**: the same `where`, the same time cursor (`mapCursor`), the same layers and the same filter as the Map view. Changing the map in the minimap changes it for the Map view too, and the other way round. There is one "current map", not two.

On top of the normal map it draws:

- **The current note**, ringed in gold if it's placed or shaped on this map.
- **Mentioned places**: notes linked from the body that are on this map get a thinner ring. This reuses the link overlay's "selected" mode, limited to body links and one hop.
- **A pulse** on a place while the cursor (in the source pane) or the mouse (in either pane) is on a link to it.

### 7.2 Interactions

The minimap works like the full map view, minus editing:

| Action | Result |
|---|---|
| Click a marker or a region | Opens that note in the editor (`openNote`), as on the full map. Unsaved text in the current note is saved first, as when switching notes today. |
| Ctrl+click | Opens it in a new tab. |
| Alt+click, or drag a marker into the source pane | Inserts `[[Note]]` at the cursor or the drop point. |
| Double-click a ringed place with its own map | Drills into that map, as on the full map. |
| Scroll, drag | Zoom and pan. |
| Hover | Tooltip with the name and type, as on the full map. |
| **⤢** in the header | Switches to the Map view at the same position, with the note selected. |

Not available in the minimap: dragging markers, right-click to create, edit mode, paint and art tools, the inspector. Markers are not draggable (`onMove` is a no-op that resolves false) and `toolActive` is set so right-click doesn't create notes.

### 7.3 The header

A slim header above the map shows the map's title (a dropdown of maps, the same list as the toolbar), the time cursor's date with **‹ ›** step buttons and a click to open a date picker, a **follow** pin, and **⤢**.

### 7.4 Following the note

With **follow** on (the default), opening a note that is placed on another map switches the minimap to that map, which is what `openNote` already does for the Map view. The minimap pans to the note's marker or shape only if it is outside the visible area, so writing about neighbouring places doesn't make the map jump around. With follow off, the minimap stays where it is and the current note simply isn't ringed if it isn't on this map.

A note with no place shows the minimap unchanged, with *Not on this map* in the header. A note in a space with no map note shows that space's grid, as the Map view does.

### 7.5 Size and performance

The minimap defaults to 220 px tall and can be dragged between 120 px and 60% of the sidebar. It calls Leaflet's `invalidateSize` on resize. It keeps its own map handle, so it never takes over `mapHandle`, which tools and export use. Labels follow the layer settings, but below a width of 300 px only the current and mentioned places are labelled, so the small map stays readable.

---

## 8. Further features

### 8.1 Scroll sync and click to source

The renderer tags each top-level block with the source line range it came from (`data-line="12-15"`). From that:

- Scrolling either pane scrolls the other so the same block is at the same height. Sync can be switched off in the View menu.
- Clicking a block in the preview moves the source cursor to the start of that block, and double-clicking selects it. Clicking a link in the preview follows the link instead.
- Moving the source cursor highlights the block it is in, in the preview, with a faint bar on its left edge.

### 8.2 Hover previews

Hovering a link, in either pane, for 400 ms shows a popover with the linked note's title, type, first image and first few paragraphs, rendered with the same renderer. Ctrl must be held in the source pane, so typing isn't interrupted, which is Obsidian's rule. The popover has *Open* and *Open in new tab* buttons. For a `#heading` link it starts at that heading.

### 8.3 Outline

The outline lists the body's headings, indented by level. Clicking one scrolls both panes to it. The heading under the source cursor is highlighted. Dragging a heading moves its whole section (the heading and everything up to the next heading of the same or higher level) as one editor transaction.

### 8.4 Backlinks and unlinked mentions

The Links section shows outgoing links and backlinks as the note panel does today, with each backlink showing the line that links here. Below them, **Unlinked mentions** lists other notes whose text contains this note's title or an alias as a whole word, outside links and code. Each has a **Link** button that turns that mention into `[[Title]]` in the other note, as one undo step.

### 8.5 Player preview

The 👁 toggle renders the preview as players would see this note right now, under the current player lens:

- `> [!secret]` blocks not yet revealed, `%% comments %%` and GM-only properties disappear.
- Links to notes players don't know become plain text.
- A banner says *Previewing as players (lens)* and how many blocks are hidden.

It uses the secret stripping in core that builds the player vault ([secrets.ts](../packages/core/src/secrets.ts)), applied to the editor's current text rather than to the saved note. A secret note shows *Players don't know about this note* instead.

### 8.6 Images: paste and drop

Pasting an image, or dropping an image file onto the source pane, copies it into the vault's attachments folder (Obsidian's setting from `.obsidian/app.json`, or `Attachments/`). The file is named after the note with a number (`Greyford 1.png`) and `![[Greyford 1.png]]` is inserted at the cursor. The copy is part of the same undo step as the text that links it. Dropping a note from the Explorer inserts a link to it.

### 8.7 Tasks and Dataview in the preview

Ticking a task checkbox in the preview toggles `[ ]` / `[x]` in the source. Dataview blocks render live in the preview, as they do under the block in the note panel today, and update when the vault changes. The source pane keeps the Dataview widget switchable in the View menu (off by default in Split, since the preview already shows the result).

### 8.8 Find and replace

CodeMirror's search panel (Ctrl+F, Ctrl+H) works in the source pane, with regular expressions and case options. It's already part of `basicSetup` but gets themed to match the app. Ctrl+Shift+F still opens the vault-wide search in the Explorer.

### 8.9 Open notes and history

The Text view keeps a tab strip of open notes. Opening a note from the Explorer or a link replaces the current tab unless it is **pinned** (double-click the tab, or Ctrl+click the link, to keep it). Alt+← and Alt+→ go back and forward through the notes visited in the current tab. Ctrl+W closes a tab. Ctrl+Tab cycles. Tabs are saved per vault, and tabs of notes that no longer exist are dropped when the vault opens.

Only the active tab has a live editor. A tab keeps its cursor and scroll position when you switch away, but its unsaved text is saved first, as switching notes does today.

### 8.10 Focus mode and writing comfort

- **Focus mode** hides the Explorer, the sidebar and the second toolbar, and dims every paragraph but the current one. Esc or F11 leaves it.
- **Typewriter scrolling** keeps the cursor line at the middle of the source pane (optional).
- **Spellcheck** uses the platform's spellchecker through CodeMirror's `spellcheck` attribute. On by default, with a toggle.
- **Word count** of the body (without frontmatter, comments or code) in the note header, and of the selection when there is one.
- **Font size** follows Ctrl+= and Ctrl+- inside the editor, remembered per vault.

---

## 9. Architecture

### 9.1 View wiring (App.tsx)

- `viewMode` gains `"text"`. A **Text** button (`data-testid="view-text"`) goes in the view group.
- When `viewMode === "text"`, the centre pane renders `<TextView>` and the right column renders `<WriteSidebar>` instead of the NotePanel / FeaturesPanel / LocalityPanel chain. `mapsShown` stays false, so the extra panes aren't mounted.
- Entering the view calls `setEditMode(false)` and resets the tool to `none`.
- `currentView` (what the player window follows) doesn't change while the Text view is on: the player window keeps the last map or timeline. The GM's writing is never mirrored ([D-T7](#12-decisions-and-alternatives)).
- `openNote` stays the single way to open a note. The Text view reads `selected`, so the Explorer, quick switcher, minimap and links all work without new plumbing.
- The global keydown handler already ignores keys typed in `.cm-editor`. Ctrl+Shift+E (view toggle) is added there.

### 9.2 New and changed modules

| Module | Contents |
|---|---|
| `src/write/useNoteEditor.ts` | **Extracted from BodyEditor**: one CodeMirror view per note path, autosave after 1 s, Ctrl+S, the `fromDisk` annotation, conflict detection and the *Keep mine / Use theirs* actions. Takes extra extensions. `BodyEditor` becomes a thin wrapper around it, so the note panel behaves exactly as today. |
| `src/write/TextView.tsx` | The main area: tab strip, note header, toolbar, split layout and divider, empty state. |
| `src/write/SourcePane.tsx` | The CodeMirror host: `useNoteEditor` plus the extensions below. Publishes the current text (debounced 150 ms) and cursor line for the preview and minimap. |
| `src/write/extensions/` | `formatting.ts` (keymap and commands), `complete.ts` (completion sources), `linkHealth.ts` (unresolved, ambiguous and leak decorations), `insertMenu.ts` (`/` menu), `hover.ts` (hover previews), `paste.ts` (images and drops), `active.ts` (active-formatting state for the toolbar). |
| `src/write/Toolbar.tsx` | The toolbar: buttons dispatch the same commands as the keymap and read the active-formatting state. |
| `src/write/PreviewPane.tsx` | Renders the current text with `markdown/render.tsx`, handles click-to-source, scroll sync, task toggling and player mode. Re-renders only blocks whose source text changed (blocks are keyed by content hash). |
| `src/markdown/render.tsx` | **Moved from player/ReadNote.tsx** (`blocks`, `inline`), extended with tables, strikethrough, footnotes, note embeds (transclusion, depth-limited to 2), secret and comment styling, and `data-line` ranges. ReadNote imports it from here, so the player view gains the same rendering. |
| `src/write/WriteSidebar.tsx` | Minimap, PropertiesForm, Outline, Links and the folded note sections. |
| `src/write/Minimap.tsx` | `MapView` + `MapEditor` (`viewOnly`) with its own handle, the header, follow, mention rings and the link pulse. Gets `where`, `mapCursor`, `layers`, `match` and `openNote` from the Workspace. |
| `src/NotePanel.tsx` | Its Timeline, Shape, Players and battle sections are split into small components, so the write sidebar can reuse them. No behaviour change. |

### 9.3 Core additions (`packages/core`)

The pure, testable parts live in core, in a new `markdown.ts`:

| Function | Purpose |
|---|---|
| `headingsOf(body)` | Headings with level, text and line, skipping code fences. For the outline and `#` completion. |
| `blockIdsOf(body)` | `^block-id` markers with their lines. For `#^` completion. |
| `linkCompletions(vault, query, ctx)` | Ranked notes for `[[`, using `fuzzyScore` plus the context boosts in §6.2. `ctx` holds the current note, the minimap's space and recent paths. |
| `linkTarget(vault, path)` | The shortest unambiguous link text for a note. |
| `unlinkedMentions(vault, path)` | Other notes mentioning the title or an alias as a whole word outside links, code and comments, with line and column. |
| `linkMention(text, at, title)` | The text with one mention turned into a link. |
| `toggleInline(text, from, to, mark)`, `setLinePrefix(text, from, to, prefix)` | The formatting transforms, as pure functions on text and a range. The CodeMirror commands are thin adapters, so the rules (toggling, nested marks, word expansion) are tested in node. |
| `stripForPlayers(vault, note, body, lens)` | The body as players would see it. Factors out what `secrets.ts` already does for player vaults, so the preview and the player vault can't disagree. |
| `wordCount(body)` | Words outside frontmatter, comments and code. |

No new mutation kinds are needed. Text uses `setBody`, images use `create` with binary content through the file service (an `asset` flag on `create`, or a `createAsset` mutation if binary content doesn't fit `create`; to be settled in 9e).

### 9.4 Dependencies

Add `@codemirror/autocomplete` and `@codemirror/search` as direct dependencies of `@worldbuilder/desktop`. Both are already installed through `codemirror`'s `basicSetup`, but direct imports should be declared. No Markdown library is added ([D-T3](#12-decisions-and-alternatives)).

---

## 10. How the design answers the pain points

| Pain point | Answer |
|---|---|
| 1. The box is small | The editor gets the main area ([§4.2](#42-the-main-area)). |
| 2. No formatted view for the GM | The preview pane, with secrets marked, and a player toggle ([§8.5](#85-player-preview)). |
| 3. Links typed blind | `[[` autocompletion, link health and create-from-link ([§6](#6-link-autocompletion)). |
| 4. No formatting help | The toolbar, shortcuts and insert menu ([§5](#5-the-toolbar-and-insert-menu)). |
| 5. Writing and the map are exclusive | The minimap, with mention rings and click-to-open ([§7](#7-the-minimap)). |
| 6. Images copied by hand | Paste and drop ([§8.6](#86-images-paste-and-drop)). |

---

## 11. Phasing

Each slice ends with a *done when* checked in the sample world (Erathis) in the web build, in the style of DESIGN.md §15. The extraction of `useNoteEditor` and the shared renderer come first, since every later slice builds on them.

```mermaid
gantt
    dateFormat YYYY-MM-DD
    axisFormat %b %y
    section Phase 9
    9a View shell, split and preview     :p9a, 2027-07-05, 2w
    9b Toolbar and insert menu           :p9b, after p9a, 2w
    9c Link autocompletion and health    :p9c, after p9b, 2w
    9d Minimap                           :p9d, after p9c, 2w
    9e Writing extras                    :p9e, after p9d, 3w
```

**9a. View shell, split and preview.** The Text button and `viewMode: "text"`; `useNoteEditor` extracted, with BodyEditor rebuilt on it; TextView with note header, empty state, Split / Source / Preview and the divider; `markdown/render.tsx` moved out of ReadNote and extended (tables, strikethrough, footnotes, secret and comment styling, `data-line`); live preview from unsaved text; scroll sync and click-to-source; WriteSidebar with Properties and Links (minimap placeholder); entering the view ends edit mode; the player window doesn't follow.
*Done when:* opening *Greyford* in the Text view shows source and formatted text side by side. Typing updates the preview within 200 ms and autosaves within 2 s as one undo step. Editing the file outside the app while typing shows the conflict banner. Clicking a paragraph in the preview puts the cursor on it. The note panel's editor behaves exactly as before (existing tests pass), and the player view renders the same as before for the sample notes.
*Status: built* (2026-12-20, see [PHASE9A.md](PHASE9A.md)). The minimap and the folded note sections in the sidebar wait for 9d and 9e.

**9b. Toolbar and insert menu.** Inline and block commands as pure core transforms with CodeMirror adapters; the keymap; the toolbar with active state and overflow; the `/` insert menu with callouts, secret block, GM comment, Dataview, template, world date and footnote; editor undo and redo buttons.
*Done when:* every toolbar command toggles cleanly on a selection, on a bare cursor and across several lines, with core tests for each transform. A secret block inserted in *Battle of Greyford* with the reveal session picked from the list reads `> [!secret] Revealed in [[Session 4]]` and shows as *Revealed in Session 4* in the preview. Ctrl+Z in the editor undoes one command, not a whole autosave.
*Status: built* (2026-12-21, see [PHASE9B.md](PHASE9B.md)). Picking a note for Ctrl+K waits for 9c's autocompletion, and copying in an image file waits for 9e.

**9c. Link autocompletion and health.** `[[`, `![[`, `#`, `#^` and `|` completion; `linkCompletions` and `linkTarget` in core; context ranking; Create "…" with the New note dialog and a guessed type; unresolved, ambiguous and leak decorations; hover previews in both panes.
*Done when:* typing `[[gre` in *House Aldor* lists *Greyford* first among the Greyford notes, with the city colour dot. Accepting writes `[[Greyford]]`. `[[Battle of Greyford#` lists *Crossing at dawn*, *The flank charge* and the battle's other headings. `[[Kestrel Watch` → *Create "Kestrel Watch"* creates the note with the place template, and the link resolves at once. Linking *Smuggling Ring* (GM folder) from a public note shows the 🔒 marker.
*Status: built* (2026-12-21, see [PHASE9C.md](PHASE9C.md)). The 🔒 sits after the link, not in the gutter. Ranking by the minimap's map came with 9d; *Open in new tab* waits for 9e.

**9d. Minimap.** `Minimap.tsx` on MapView + MapEditor view-only with its own handle; the header with map menu, date stepping, follow and ⤢; current-note and mention rings; link pulse from cursor and hover; click, Ctrl+click and Alt+click; drag a marker into the source; resizing and collapsing.
*Done when:* with *Battle of Greyford* open, the minimap rings Greyford and the places the note links. Moving the cursor onto `[[The Grey]]` pulses the river. Clicking *Varn* on the minimap opens Varn in the editor with no text lost from the battle note. Opening *North Gate* (placed on the Varn City map) switches the minimap to Varn City, and ⤢ shows the Map view at the same place. The full Map view's marker dragging, edit mode and export still work (the minimap never takes `mapHandle`).
*Status: built* (2026-12-21, see [PHASE9D.md](PHASE9D.md)). Mentioned places are ringed on their markers rather than through the link overlay, and a linked shape is outlined in gold since it has no marker to pulse. The header has no date picker. Ctrl+click waits for 9e's tabs.

**9e. Writing extras.** Outline with section moves; backlink context lines and unlinked mentions with Link; player preview with `stripForPlayers`; image paste and drop; task toggling in the preview; open-note tabs, pinning and history; focus mode, typewriter scrolling, spellcheck, word count and font size; themed search panel.
*Done when:* unlinked mentions of *Thessa* list the notes naming it without a link, and *Link* fixes one as a single undo step. The player preview of *Queen Isra* hides the *GM only* secret block, and shows the block revealed in Session 5 only under a lens at Session 5 or later. It matches the player window under the same lens, checked by a core test that compares `stripForPlayers` with the player vault. A pasted screenshot lands in the attachments folder and shows in the preview. Tabs survive reopening the vault.
*Status: built* (2026-12-21, see [PHASE9E.md](PHASE9E.md)). NotePanel's sections are reused through a `sectionsOnly` mode rather than split into components. A pasted image isn't part of the undo step (the file stays when Undo removes its link). The sample world gained one unlinked mention of Thessa, in Saltcliff.

---

## 12. Decisions and alternatives

| # | Decision | Chosen | Alternatives considered | Reason |
|---|---|---|---|---|
| D-T1 | Editor engine | CodeMirror 6, as today | ProseMirror / TipTap (WYSIWYG); Monaco | Already used and tested in BodyEditor, it edits plain text, so round-trip safety is free, and it is what Obsidian uses. WYSIWYG editors normalise Markdown when they save it. |
| D-T2 | Split source and preview, not live preview | Split first; live preview later if wanted | Obsidian-style inline live preview | Split is far simpler, never hides syntax the user needs to see, and the user asked for it. Live preview needs per-construct decorations and cursor-aware reveal, a phase of its own. |
| D-T3 | Renderer | Extend ReadNote's React-element renderer, shared by preview and player view | markdown-it or remark with an HTML sanitiser | No HTML from notes ever reaches the DOM, the GM and players see the same rendering, and Obsidian syntax (wikilinks, callouts, `%%`, `==`) is handled directly rather than through plugins. Cost: we maintain the parser. |
| D-T4 | What the editor edits | The body; properties stay in the form | Whole file with frontmatter in the source | The form already validates typed and dated values. Two ways to edit the same YAML would fight over formatting. A raw YAML toggle in the form (DESIGN.md §5.3) covers power users. |
| D-T5 | Which map the minimap shows | The same `where` as the Map view | A separate minimap-only map; always the note's own space | "The currently viewed map" means one shared current map. Follow covers the note's own space. |
| D-T6 | Undo inside the editor | The editor's own history for typing and commands; the vault's history per autosave | Only the vault's history | Vault undo steps are whole autosaves, too coarse for typing. The global Ctrl+Z handler already defers to the editor when it has focus, and the toolbar's buttons act on the editor. The History menu still lists the autosave steps. |
| D-T7 | Player window while writing | Keeps the last map or timeline | Mirror the preview in player mode | Writing is preparation, not play. Mirroring risks showing half-written text to the table. |
| D-T8 | Where formatting rules live | Pure transforms in core, adapters in desktop | All inside CodeMirror commands | The desktop app has no test runner. Core's node tests can cover the fiddly cases (nested marks, multi-line prefixes) cheaply. |

---

## 13. Open questions

1. **Live preview.** After 9e, is an Obsidian-style live preview mode worth adding as a fourth layout?
2. **Map embeds in notes.** Should a fenced block such as ```` ```wb-map space: varn at: [120, 340] zoom: 3 ```` render a static map in the preview (and in exports)? It would let city guides show a district inline.
3. **Several notes side by side.** Should the Text view allow two editors split (a session log beside a place), or is one editor plus hover previews enough?
4. **Templates for property-guessed types.** When *Create* guesses a type from context and the guess is wrong, should the dialog remember the correction per folder?
5. **Rename from the header.** Wait for link-safe renaming (DESIGN.md §5.5), or allow F2's current rule (only notes nothing links to) in the meantime?

---

## 14. Risks

| # | Risk | Mitigation |
|---|---|---|
| R1 | Two editors on the same note (note panel and Text view) diverge or both autosave. | Only one is ever mounted: the write sidebar has no body editor, and switching views unmounts one, which saves its pending text first (the cleanup that already exists). |
| R2 | The preview diverges from Obsidian's rendering. | Keep a fixture of tricky Markdown from the sample vault and compare with Obsidian by hand once per slice. Unknown syntax renders as plain text, never as nothing. |
| R3 | Re-rendering a long note on every keystroke is slow. | Debounce 150 ms, key blocks by content hash, and render Dataview widgets lazily when scrolled into view. Target: under 16 ms per update for a 5,000-word note. |
| R4 | Scroll sync jumps around with Dataview results and images of unknown height. | Sync on block boundaries with `data-line`, re-measure after images load, and let the user switch sync off. |
| R5 | A second Leaflet map slows the app or steals the main map handle. | The minimap has its own handle, mounts only in the Text view, and pauses rendering while collapsed. |
| R6 | The player preview and the real player vault disagree, showing the GM a false picture. | One function, `stripForPlayers`, used by both, with a test over the sample vault. |
| R7 | Autocompletion is slow in large vaults. | Rank from the in-memory index with a cap of 50 rows. `quickSwitch` already handles the sample vault in well under a frame. |

---

## 15. Testing

- **Core (node test runner)**, a new `packages/core/test/phase9.test.ts`: `headingsOf`, `blockIdsOf`, `linkCompletions` ranking and alias matches, `linkTarget` with duplicate titles, `unlinkedMentions` (skipping links, code, comments and partial words), `linkMention`, each formatting transform (toggle on and off, bare cursor, multi-line, nested marks), `wordCount`, and `stripForPlayers` compared with the player vault for every sample note.
- **Web build checks** per slice, run in the browser with the sample world, as in earlier phases: the done-when steps, plus a check that the Map view, note panel editor and player view behave as before.
- **Regression**: every existing core test still passes. The note panel keeps its `data-testid="body-editor"` hook.

---

## Appendix A: Writing the Battle of Greyford, end to end

1. The GM presses **Text** with *Battle of Greyford* selected. The editor fills the main area, and the minimap shows Erathis at 1037 with the battle's marker ringed and Greyford and The Grey marked as mentioned places.
2. They type `The Aldor vanguard waded [[the gr`, pick *The Grey* from the list, and watch the river pulse on the minimap.
3. They type `/sec`, press Enter, and pick *Session 5* from the reveal list. They write what the players mustn't learn yet inside the block.
4. They press 👁. The secret block disappears from the preview, and the banner says one block is hidden.
5. They write `[[Captain Orrin Hale` and choose *Create "Captain Orrin Hale"*. The New note dialog guesses *person*, and the link turns blue.
6. They paste a sketch of the battlefield. It's saved as `Battle of Greyford 1.png` and appears in the preview.
7. They click *Greyford* on the minimap to check a detail. The battle note was saved, and the town's note opens in a new tab because the battle tab was pinned. Alt+← takes them back.

## Appendix B: Shortcut sheet

| Shortcut | Action |
|---|---|
| Ctrl+Shift+E | Toggle the Text view |
| Ctrl+E | Cycle Split / Source / Preview |
| Ctrl+B / Ctrl+I | Bold / italic |
| Ctrl+Shift+X / Ctrl+Shift+H | Strikethrough / highlight |
| Ctrl+\` | Inline code |
| Ctrl+0 … Ctrl+6 | Normal text / heading level |
| Ctrl+Shift+8 / Ctrl+Shift+7 | Bulleted / numbered list |
| Ctrl+L | Task, or toggle a task's checkbox |
| Ctrl+Shift+. | Quote |
| Ctrl+K / Ctrl+Shift+K | Link to note / external link |
| `/` at line start | Insert menu |
| Ctrl+Space | Autocomplete |
| Ctrl+S | Save now |
| Ctrl+F / Ctrl+H | Find / replace in the note |
| Ctrl+Shift+P | Player preview |
| Ctrl+hover a link | Hover preview (in the source pane) |
| Alt+← / Alt+→ | Back / forward |
| Ctrl+W / Ctrl+Tab | Close / next tab |
| F11 | Focus mode |
| Ctrl+= / Ctrl+- | Editor font size |
