---
title: Worldbuilder — UX review
status: draft
version: 0.1
date: 2026-12-20
tags: [ux, review, worldbuilder]
---

# Worldbuilder — UX review

> A review of the desktop app as it stands after Phase 8e and 9a. It assumes the Text view is finished as [TEXT-EDITOR.md](TEXT-EDITOR.md) describes it: toolbar, `/` menu, link completion, minimap, tabs and focus mode. Problems that the Text view design already solves are left out, except where they also affect the rest of the app.
>
> Each item gives the **problem**, what it **costs the user**, and a **proposed fix**. Items are grouped by area and tagged with a priority:
> - **P1**: hurts most sessions, or risks lost work or leaked secrets.
> - **P2**: friction that a regular user meets every day.
> - **P3**: polish.
>
> [§11](#11-summary-and-suggested-order) lists the items in a suggested order of work.

**How this was reviewed.** The web build with the Erathis sample world, at 1024 × 768 and 1600 × 900, going through Map, Timeline, Table, Graph and Text views, map edit mode, the note panel, the New note dialog and the Players menu. Then a read of `App.tsx`, `NotePanel.tsx`, `PropertiesForm.tsx`, `NewNoteDialog.tsx`, `Explorer.tsx`, `styles.css`, and the UX outline in [DESIGN.md §12](DESIGN.md#12-ux-outline). The native Tauri window was not run.

---

## 1. Global layout and chrome

### 1.1 Two toolbars that mix global and map-only controls (P1)

**Problem.** The top bar has 20+ controls, and the second bar holds the map filter, Panes, Layers, Ranges, Links and Export map. The map-only controls stay visible in Timeline, Table, Graph and Text views, where they do nothing or something unclear (Layers and Export map in the Table view, the place filter in the Text view). At 1024 px the two bars wrap into four rows and take about 140 px, close to a fifth of the window.

**Cost.** New users can't tell which controls belong to the view they're in. Small screens lose the map.

**Fix.**
- Keep in the top bar only what's global: vault name, **Go to…**, the view switch, Players, Undo/Redo/History, and a single **World ▾** menu holding Types, Icons and Calendars (they're settings, used rarely).
- Make the second bar belong to the view: each view renders its own bar. Map: map picker, breadcrumb, filter, Panes, Layers, Ranges, Links, Export. Timeline: lanes, filter, New session. Table: type, columns, CSV. Graph: its options (moved up from the canvas). Text: the Text view toolbar.
- Move the **Map** picker and breadcrumb into the map's own bar, since they mean nothing outside the map views.
- Below 1280 px, fold the filter's Type / Tag / Region / Time chips into one **Filter ▾** button showing the number of active filters.

### 1.2 The right column is empty space when nothing is selected (P2)

**Problem.** With no note selected, the right column (about 370 px) shows only *Pick a note in the list or on the map.*

**Cost.** A third of the screen is wasted on the default state, which is also the first thing a new user sees.

**Fix.** Either collapse the column when it has nothing to show (the map grows, and it slides back in on selection), or fill it with a useful **map overview**: the current map's title and date, counts by type, *Unplaced notes* ([§3.3](#33-no-unplaced-list)), Checks, and recently edited notes. Add a toggle (Ctrl+\\) to hide either sidebar by hand, as in Obsidian and VS Code.

### 1.3 Banners stack and push the workspace down (P3)

**Problem.** Config errors, time errors, calendar drift and the player-preview banner each add a full-width row above the panes.

**Fix.** Collect warnings into one **⚠ n** badge in the status bar that opens a list with the fixes (*Review in Calendars*, *Open config.yaml*). Keep a full-width banner only for the player preview, because it changes what the whole app shows.

### 1.4 No light theme and no high-contrast option (P2)

**Problem.** The app is dark only (`styles.css` has no theme switch, no `prefers-color-scheme`), though [DESIGN.md §12](DESIGN.md#12-ux-outline) lists light and dark themes. Muted text (paths, units, hints, the map hint) is dark grey on near-black and hard to read, especially on a projector or a second screen for players.

**Fix.** Move colours to CSS variables in two sets (`[data-theme=light|dark]`), follow the system by default with a manual override, and raise the muted text colour to WCAG AA contrast (4.5:1). The player window should get its own theme choice, since table lighting differs from the GM's desk.

### 1.5 No command palette (P2)

**Problem.** Many actions exist only as a button in one place, or as a single-letter shortcut that is shown only in a hint (E, I, M, L, G, P, F2 in edit mode). [DESIGN.md §12](DESIGN.md#12-ux-outline) promises a command palette, and it isn't built.

**Cost.** Features are hard to find (calendar import, Obsidian property types, compare dates, set present date), and shortcuts can't be learned.

**Fix.** Add **Ctrl+P** (Ctrl+Shift+P is taken by the player preview in the Text view; use Ctrl+P and move the print shortcut, which a desktop app doesn't need). Each entry has a name, its shortcut and the view it needs. Register commands from each module (views, map tools, timeline, players, world settings) into one list, so the palette, the menus and a **Keyboard shortcuts** sheet (`?`) come from the same source.

### 1.6 Status messages don't go away, and errors are easy to miss (P2)

**Problem.** The status bar keeps the last message until another one replaces it (`setStatus` has no timeout). An error from a failed write looks the same size as *Moved Varn*, at the bottom right. The bar also shows developer information (*158 notes indexed in 454 ms*).

**Fix.**
- Clear info messages after about 5 s. Keep errors until dismissed, and show them as a toast near the place the action came from, with **Undo** on successful edits (*Moved Varn · Undo*).
- Replace the indexing time with what the user cares about: the breadcrumb, the map scale and the Checks count, as in the DESIGN.md outline. Move the timing into an *About this vault* dialog.

### 1.7 Native `confirm`, `alert` and `prompt` dialogs (P2)

**Problem.** Deleting notes, removing icons and units, replacing phases, and several battle tools (name a unit, label an arrow, arrival time) use the browser's `confirm()`, `alert()` and `prompt()` (about 15 places, mostly in `battle/BattleView.tsx` and `battle/BattlePanel.tsx`). They block the window, can't be styled, show the page origin in the web build, and can't offer choices or validation.

**Fix.** One small in-app `Dialog` and `askText` helper (focus trap, Esc, Enter, inline validation), and a popover form at the click point for the battle tools, so the user names the unit where it's placed. Since every delete is undoable, replace most confirmations with *Deleted Varn · Undo* toasts. Keep confirmations only for actions that can't be undone.

### 1.8 First run with an empty vault (P2)

**Problem.** The welcome screen offers only *Open vault folder…*. A vault with notes but no coordinates, types or maps opens on an empty map with nothing to explain the next step.

**Fix.** A **Get started** checklist in the empty right column ([§1.2](#12-the-right-column-is-empty-space-when-nothing-is-selected-p2)): add a map image, place a note (drag from the list), add a type, set the calendar. Each step opens the right dialog. Offer *Open the sample world* on the welcome screen, and a *Recent vaults* list.

---

## 2. Map view

### 2.1 The permanent hint box covers the map (P2)

**Problem.** The map hint (*E to edit · I to inspect a point · Drag to move · Right-click to add · …*) is a five-line box at the bottom left, always on when no tool is active. At 1024 px it covers about a sixth of the map.

**Fix.** Show the hint the first few times, then collapse it to a small **?** button that opens the shortcut sheet ([§1.5](#15-no-command-palette-p2)). Show the hint that matters at the moment instead: while dragging a note from the list, *Drop to place*; with a ringed place hovered, *Double-click to open its map*.

### 2.2 The map doesn't fill its pane, and the window resize leaves it small (P2)

**Problem.** At 1600 × 900 the Erathis map sat at the same size as at 1024 px, in the middle of a large empty pane, until zoomed by hand. The home button (⌂) fits it, but nothing does so on resize.

**Fix.** On the first load of a map and when the pane resizes, if the user hasn't panned or zoomed since, fit the map's bounds. Remember the view per map once the user moves it (the viewport is already tracked for the player window).

### 2.3 Labels overlap, and the selected place doesn't stand out (P2)

**Problem.** At the default zoom, *Aldor*, *Varn* and *The Marches* labels overlap, and the hover tooltip hides neighbouring labels. The selected marker gets only a thin highlight, hard to find once the map is busy.

**Fix.** Label collision: hide the lower-ranked of two overlapping labels (rank by type's `minZoom`, then by population or link count), and show it on hover. Give the selected note a clear ring and a pulse when it is selected from outside the map (list, search, link), as the Text view's minimap does.

### 2.4 Editing tools have icon-only rails (P3)

**Problem.** In edit mode, the tool rail is 15 icon buttons with no labels. The brush, line brush, wand, scissors and sketches icons are hard to tell apart, and the shortcuts are only in tooltips.

**Fix.** Group the rail with separators (Select · Draw · Paint · Topology · Measure), show the shortcut letter in a corner of each button, and add an option for labels under the icons. Show the active tool's name and options in the top strip, which already shows *Selected: Varn · Draw shape*.

### 2.5 Right-click to create is the only way to add a placed note (P3)

**Problem.** Creating a note on the map needs a right-click, which isn't discoverable and isn't possible on a touch screen or a trackpad without a setting. The *Drag a note from the list to place it* option is also only in the hint.

**Fix.** A **+ Place** tool in the map's top-right buttons (next to Inspect and Measure): click the map, the New note dialog opens with the coordinates. Keep right-click as the shortcut, and add a context menu with *New note here*, *Inspect here*, *Measure from here* and *Copy coordinates*.

---

## 3. Explorer

### 3.1 No context menu, rename or move (P1)

**Problem.** The Explorer can open a note, start a drag and create a note, nothing else. Renaming exists only as F2 on the map in edit mode, and only for notes nothing links to. There's no way to move a note to another folder, duplicate it or delete it from the list.

**Cost.** Basic file housekeeping needs Obsidian, which breaks the promise that a GM can stay in Worldbuilder.

**Fix.** Build link-safe rename from [DESIGN.md §5.5](DESIGN.md#55-renames-and-link-maintenance) (one undoable operation that updates links in bodies, properties and scenario files). Then a context menu on notes and folders: *Open*, *Open in Text view*, *Show on map*, *Rename* (F2), *Move to…*, *Duplicate*, *New note here*, *Delete*. Drag a note onto a folder to move it.

### 3.2 Folders start collapsed and the list has no keyboard navigation (P2)

**Problem.** Every group starts collapsed, and *Expand all* is the only alternative. The tree is `role="tree"` but has no arrow-key navigation, so it isn't usable from the keyboard or with a screen reader.

**Fix.** Remember expanded folders per vault, and expand the path to the selected note when a note is opened elsewhere (*Reveal in list*). Add arrow keys (up, down, left to collapse, right to expand), Enter to open, and `role="treeitem"` with `aria-expanded` on rows.

### 3.3 No unplaced list (P2)

**Problem.** [DESIGN.md §12](DESIGN.md#12-ux-outline) describes an **Unplaced** list of notes of placeable types that have no location yet. It doesn't exist, so finding what still needs placing means scanning the tree.

**Fix.** An *Unplaced* group at the bottom of the Files and Types tabs (count in the header), filtered to placeable types and the current map's space. Dragging from it places the note, as dragging from the tree already does.

### 3.4 Search results lack context (P3)

**Problem.** Search results and the quick switcher show titles, but not why a note matched.

**Fix.** Show the matching line with the term highlighted, the type dot and folder. Clicking a result opens the note in the Text view with the match selected.

---

## 4. Note panel and properties

### 4.1 Properties are raw text boxes (P1)

**Problem.** Most fields are plain text inputs. `coords` is typed as `[1180, 1420]`, `tags` as `[major, port]`, dates as `0562-01-01` in a text box, and link fields as a bare name. Only enums and booleans have their own widget. A typo in a list or date is saved as a string and only shows up later as a warning or a wrong map position.

**Cost.** The most common editing task is the most error-prone one, and it exposes YAML syntax that the form exists to hide.

**Fix.** Widgets by field type, as [DESIGN.md §5.3](DESIGN.md#53-editor) describes:
- **Links**: a chip with the type dot, click to open, and the same autocompletion as `[[` in the Text view. Lists of links as chips with **+**.
- **Tags and lists**: chips, Enter to add, Backspace to remove.
- **Dates**: a calendar-aware date picker in the note's calendar, with the typed form still allowed, and the parsed date shown in words below (already done for `fc-date`).
- **Location**: space and coordinates as a small widget with *Place on map*, *Show on map*, and a minimap preview; not two raw rows.
- **Numbers**: show formatted (`84,000`) and validate on blur.
- A **raw YAML** toggle for the whole form, for power users.

*Status: built* (2026-12-21) in [PropertyInputs.tsx](../apps/desktop/src/PropertyInputs.tsx), except the minimap preview for location and the raw YAML toggle. Inputs are chosen from the schema's field type, or for keys without a field, from the key (`tags`, `aliases`, `coords`, `fc-*`, `image`) and the value (booleans, numbers, links, lists): link picker with completion filtered by `target` and an open button, link and tag chips, numbers with separators that refuse non-numbers, `x`/`y` boxes for coordinates, a date picker in the note's calendar (day, month or year, or the time cursor's date), an image box with a thumbnail, and text that grows as it wraps (Shift+Enter for a new line). Esc puts the saved value back without saving.

### 4.2 The form shows every key in one list (P2)

**Problem.** System keys (`type`, `space`, `coords`, `fc-date`), schema fields, GM-only fields, empty suggested fields (`shape`, `allies`, `fc-end`) and the *new property* row are all in one list, about 20 rows for Varn. The body and links are below the fold.

**Fix.** Group the form: a compact header (type, location, dates as one line each), then the schema's fields, then GM fields with a red edge, then other keys. Collapse empty suggested fields under *+ Add field ▾* instead of showing them as ghost rows. Remember collapsed groups per vault.

### 4.3 Timeline, Shape and Players sections are only in the note panel (P2)

**Problem.** In the Text view sidebar these sections aren't there yet ([PHASE9A.md](PHASE9A.md)), and [TEXT-EDITOR.md §4.3](TEXT-EDITOR.md#43-the-sidebar) plans them. In the note panel they sit below the body editor, so they're far from the top.

**Fix.** Order the note panel by use: header and actions, Properties, Players (for secret notes), Timeline, Shape, Links. With the Text view handling long text, the note panel's body editor can shrink to a short preview with *Edit in Text view* (Ctrl+Shift+E), so the sections below come into view.

### 4.4 Delete sits next to everyday buttons (P3)

**Problem.** **Delete** is in the same row as *Open Varn City* and *Show on map*, at the same size.

**Fix.** Move Delete, Rename, Move and Duplicate into a **⋯** menu in the note header. It's undoable, but a stray click still costs a round trip to History.

---

## 5. New note dialog

### 5.1 Type and folder are free text (P2)

**Problem.** The type is a text box with a `datalist`, defaulting to `note` (or `city` on the map). A misspelt type creates an untyped note silently. The folder is free text, so notes of one type scatter across folders, and nothing suggests the folder notes of that type usually live in.

**Fix.** A type picker with the type colours, grouped by base type (place, person, history), with the template it uses. Pick the folder from existing folders, and when the type changes suggest the folder most notes of that type are in (the Features panel already does this for new features). Show where the note will appear: *Placed at 1180, 1420 on Erathis*, *Dated 15 Rainmoon 1040*.

### 5.2 No way to set key properties at creation (P3)

**Problem.** After creating a city, the user has to find region, ruler and population in the long form.

**Fix.** Show the type's required or most used fields (from the schema) as optional rows in the dialog, with *Create and open* and *Create another* buttons.

---

## 6. Time

### 6.1 The time bar takes three rows (P2)

**Problem.** The time bar is three rows (playback and speed, date and Timeless/Present, Bookmarks/Window/Sync) plus the histogram, about 130 px under every map, Table and Graph.

**Fix.** One row: ⏮ ◀ ▶ ▶ step and speed, the date field (click opens the date picker), and an overflow **⋯** for Window, Sync, Bookmarks, Timeless and Present. The histogram becomes the scrubber itself, 24 px tall, with bookmarks and sessions as ticks. Add a collapse arrow to hide it entirely for maps where time doesn't matter.

### 6.2 No keyboard control of time (P2)

**Problem.** [DESIGN.md §12](DESIGN.md#12-ux-outline) plans Space for play and pause, `,` `.` for steps and `[` `]` for phases. In the time bar only the date field reacts to keys.

**Fix.** Add these shortcuts while the map, timeline or battle view has focus, and register them in the command palette.

### 6.3 Timeline labels are cut off (P3)

**Problem.** In the Timeline view, short spans and events near the right edge show truncated or overlapping labels (*Battl*, *Siege*, the right column of characters), and the lane headers (*battle 4*, *capital 2*) use raw type names.

**Fix.** Put labels that don't fit outside the bar, or show them on hover. Stack events that collide into extra rows. Use the schema's display name and colour for lane headers, with a collapse arrow on each lane.

---

## 7. Table and Graph views

### 7.1 Table: editing is hidden behind a double-click (P3)

**Problem.** Cells are editable only by double-click, which isn't shown anywhere. Columns can't be resized, and long property names cut off.

**Fix.** A pencil on hover, and Enter or F2 to edit the focused cell. Arrow keys move between cells. Drag column edges to resize. Remember widths per type.

### 7.2 Graph: most nodes have no label, and there's no way to focus (P2)

**Problem.** In the sample world only the selected note's neighbours are labelled. The rest of the 51 nodes are anonymous dots. There's no search or *focus on this note* mode, so the graph is hard to use beyond the selected note.

**Fix.** Label nodes on hover and above a zoom level. Add a **Local** mode (the selected note and n hops, as the link overlay on the map has) as the default, and *Global* as an option. A search box highlights and centres a node. Colour by type with the legend open by default.

---

## 8. Players and secrets

### 8.1 It's not clear what the player window shows right now (P1)

**Problem.** The player window follows the GM's view by default. A small *connected* state is in the Players menu, but nothing in the main window says *players can see this map now*. Secret notes are stripped from the player vault, but the map choice, viewport, time and battle are mirrored, so a GM who pans to a spoiler area or scrubs time ahead while *follows my view* is on shows that to the table. (Not checked in this review: what the player window shows when the GM opens a map that is itself secret.)

**Fix.** While a player window is connected, show a permanent **● Live to players** pill in the top bar, with the lens. Clicking it opens the Players menu. When *follows my view* is on and the GM opens a map or battle that is GM-only, or moves the time cursor past the lens's session, pause following and say so in the pill (*Paused: GM-only map*), rather than mirroring. A **Hold** shortcut (for example Ctrl+Shift+H outside the editor) freezes the player view while the GM looks something up.

### 8.2 The Players menu explains secrets in a paragraph (P3)

**Problem.** The menu has a dense paragraph listing every way to mark a secret.

**Fix.** Replace it with a *How secrets work* link to a short help page, and show live counts instead: *12 secret notes, 4 secret callouts, 3 GM fields hidden under this lens*.

---

## 9. Text view (beyond its design)

The Text view design covers most writing problems. These are issues it doesn't address, or creates:

### 9.1 Two editors for one note (P2)

**Problem.** After the Text view is done, the note panel still has its own small body editor. Users will have two places to write the same text, with different features (no toolbar, no completion, no preview in the note panel).

**Fix.** Make the note panel's body a read-only preview (rendered with `markdown/render.tsx`) with an **Edit** button that opens the Text view, or give the small editor the same extensions (completion, link health, toolbar shortcuts). The first is simpler and avoids the "which editor am I in" question.

### 9.2 The Explorer stays open in focus-heavy writing (P3)

**Problem.** In the Text view the Explorer, the second toolbar and the map filter all stay, until focus mode hides everything.

**Fix.** With per-view second bars ([§1.1](#11-two-toolbars-that-mix-global-and-map-only-controls-p1)), the Text view gets only its own toolbar. Add a middle setting between normal and focus mode: hide the Explorer only (Ctrl+\\).

---

## 10. Accessibility and consistency

### 10.1 Dialogs and menus aren't marked up as dialogs (P2)

**Problem.** Modals use a `div.modal-backdrop`, with focus set by hand, no focus trap, and few `role="dialog"` / `aria-modal` attributes (9 for all dialogs and menus). Many icon buttons (🔗, 🔒, ×, ⌂, the tool rail) depend on `title` for their name.

**Fix.** One `Modal` and one `Popover` component used everywhere, with focus trap, return of focus, Esc, `role`, `aria-labelledby`. Give icon buttons an `aria-label`. Run an automated check (axe) over each view in the web build as part of the per-phase checks.

### 10.2 Inconsistent wording and buttons (P3)

**Problem.** The same action has different names: *Go to…* and *quick switcher*, *Both* for map and timeline, *Show on map* and the minimap's ⤢, *Checks (6)* as a button and *Checks → History* in the docs. Some buttons are emoji (⚔, 🔗, 🔒), others text.

**Fix.** A short glossary of action names for the UI (one name per action, matching the docs), and one icon set (line icons in the type colours) instead of emoji. Rename *Both* to *Map + Timeline*.

### 10.3 Nothing works at narrow widths (P3)

**Problem.** `styles.css` has no media queries. Below about 1100 px, the three columns squeeze the map. The Text view stacks below 640 px, but the rest doesn't adapt.

**Fix.** Below 1280 px, the right column becomes an overlay drawer over the map, opened on selection. Below 1024 px the Explorer becomes a drawer too. The player window, often on a TV, should scale its fonts with the window size.

---

## 11. Summary and suggested order

| # | Item | Area | Priority | Size |
|---|---|---|---|---|
| [4.1](#41-properties-are-raw-text-boxes-p1) | Typed property widgets (links, tags, dates, location) | Properties | P1 | L |
| [1.1](#11-two-toolbars-that-mix-global-and-map-only-controls-p1) | Per-view second toolbar, slimmer top bar | Layout | P1 | M |
| [3.1](#31-no-context-menu-rename-or-move-p1) | Link-safe rename, move and an Explorer context menu | Explorer | P1 | L |
| [8.1](#81-its-not-clear-what-the-player-window-shows-right-now-p1) | *Live to players* indicator, no mirroring of GM-only maps | Players | P1 | S |
| [1.6](#16-status-messages-dont-go-away-and-errors-are-easy-to-miss-p2) | Toasts with Undo, errors that stay | Layout | P2 | S |
| [1.7](#17-native-confirm-alert-and-prompt-dialogs-p2) | In-app dialogs instead of `confirm` / `prompt` | Layout | P2 | M |
| [1.5](#15-no-command-palette-p2) | Command palette and shortcut sheet | Layout | P2 | M |
| [1.2](#12-the-right-column-is-empty-space-when-nothing-is-selected-p2) | Use or collapse the empty right column | Layout | P2 | S |
| [2.1](#21-the-permanent-hint-box-covers-the-map-p2) | Collapsible map hint | Map | P2 | S |
| [2.2](#22-the-map-doesnt-fill-its-pane-and-the-window-resize-leaves-it-small-p2) | Fit the map on load and resize | Map | P2 | S |
| [2.3](#23-labels-overlap-and-the-selected-place-doesnt-stand-out-p2) | Label collision and selection ring | Map | P2 | M |
| [4.2](#42-the-form-shows-every-key-in-one-list-p2) | Grouped properties form | Properties | P2 | M |
| [4.3](#43-timeline-shape-and-players-sections-are-only-in-the-note-panel-p2) | Reorder the note panel | Note panel | P2 | S |
| [9.1](#91-two-editors-for-one-note-p2) | One editor per note (preview in the note panel) | Text | P2 | S |
| [5.1](#51-type-and-folder-are-free-text-p2) | Type picker and folder suggestion | New note | P2 | S |
| [6.1](#61-the-time-bar-takes-three-rows-p2) | One-row time bar | Time | P2 | M |
| [6.2](#62-no-keyboard-control-of-time-p2) | Time shortcuts | Time | P2 | S |
| [3.2](#32-folders-start-collapsed-and-the-list-has-no-keyboard-navigation-p2) | Remembered folders, keyboard tree | Explorer | P2 | S |
| [3.3](#33-no-unplaced-list-p2) | Unplaced list | Explorer | P2 | S |
| [7.2](#72-graph-most-nodes-have-no-label-and-theres-no-way-to-focus-p2) | Local graph, labels, search | Graph | P2 | M |
| [1.4](#14-no-light-theme-and-no-high-contrast-option-p2) | Light theme and contrast | Layout | P2 | M |
| [1.8](#18-first-run-with-an-empty-vault-p2) | Get started checklist, recent vaults | Layout | P2 | S |
| [10.1](#101-dialogs-and-menus-arent-marked-up-as-dialogs-p2) | Shared Modal / Popover, aria labels | Accessibility | P2 | M |
| [1.3](#13-banners-stack-and-push-the-workspace-down-p3) | Warnings into a status-bar badge | Layout | P3 | S |
| [2.4](#24-editing-tools-have-icon-only-rails-p3) | Grouped, labelled tool rail | Map | P3 | S |
| [2.5](#25-right-click-to-create-is-the-only-way-to-add-a-placed-note-p3) | + Place tool and map context menu | Map | P3 | S |
| [3.4](#34-search-results-lack-context-p3) | Search result context | Explorer | P3 | S |
| [4.4](#44-delete-sits-next-to-everyday-buttons-p3) | Note actions in a ⋯ menu | Note panel | P3 | S |
| [5.2](#52-no-way-to-set-key-properties-at-creation-p3) | Key fields in the New note dialog | New note | P3 | S |
| [6.3](#63-timeline-labels-are-cut-off-p3) | Timeline label layout | Time | P3 | M |
| [7.1](#71-table-editing-is-hidden-behind-a-double-click-p3) | Visible, keyboard table editing | Table | P3 | S |
| [8.2](#82-the-players-menu-explains-secrets-in-a-paragraph-p3) | Secret counts instead of a paragraph | Players | P3 | S |
| [9.2](#92-the-explorer-stays-open-in-focus-heavy-writing-p3) | Hide the Explorer on its own | Text | P3 | S |
| [10.2](#102-inconsistent-wording-and-buttons-p3) | UI glossary and one icon set | Consistency | P3 | M |
| [10.3](#103-nothing-works-at-narrow-widths-p3) | Drawers at narrow widths | Layout | P3 | M |

Sizes: S is up to a few days, M about a week, L two weeks or more.

**Suggested order.**
1. **Quick wins** (one slice, about two weeks): 8.1, 1.6, 2.1, 2.2, 1.2, 4.3, 9.1, 5.1, 6.2, 3.2. Each is small and fixes something met in every session.
2. **Shared UI pieces**: 1.7 and 10.1 (Modal, Popover, toast), then 1.5 (command registry and palette). Later items reuse them.
3. **Layout**: 1.1 per-view toolbars, 6.1 time bar, 1.3 warnings, 10.3 drawers.
4. **Properties**: 4.1 and 4.2, which share the link completion built for the Text view (9c).
5. **Files**: 3.1 rename and move, 3.3 unplaced list, 3.4.
6. **The rest** as polish alongside feature phases: 2.3, 2.4, 2.5, 6.3, 7.x, 1.4, 10.2.
