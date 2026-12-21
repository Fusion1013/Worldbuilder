# Phase 9c report: Link autocompletion and health

Date: 2026-12-21. Scope (from [TEXT-EDITOR.md §11](TEXT-EDITOR.md#11-phasing)):
- `[[`, `![[`, `#`, `#^` and `|` completion.
- `linkCompletions` and `linkTarget` in core, with context ranking.
- *Create "…"* with the New note dialog and a guessed type.
- Unresolved, ambiguous and leak decorations.
- Hover previews in both panes.

*Done when:*
- Typing `[[gre` in *House Aldor* lists *Greyford* first among the Greyford notes, with the city colour dot. Accepting writes `[[Greyford]]`.
- `[[Battle of Greyford#` lists *Crossing at dawn*, *The flank charge* and the battle's other headings.
- `[[Kestrel Watch` → *Create "Kestrel Watch"* creates the note with the place template, and the link resolves at once.
- Linking *Smuggling Ring* (GM folder) from a public note shows the 🔒 marker.

**All pass** in the web build with the sample world, with one change to the third check: the sample world has no place template, so the note was made with the City template (see "Deviations"). The native window was not run.

## What was built

### Core (`packages/core/src/linking.ts`)

| Function | Does |
|---|---|
| `linkCompletions(vault, query, ctx)` | Notes for `[[query`, using the quick switcher's fuzzy score on titles and aliases. Notes rank higher when the current note links to them or is linked from them, when they are in the same map space, and when they were opened recently. The current note and the templates folder aren't offered. Each hit carries its link text. |
| `linkTarget(vault, path)` | The shortest link text that resolves to the note: its title, or as much of its folder path as a shared title needs. |
| `headingsOf`, `blockIdsOf`, `hasAnchor` | Headings and `^block` ids outside code blocks. `hasAnchor` matches headings ignoring case and spacing, and accepts nested `#A#B` headings. |
| `vaultTags(vault)` | Tags with their counts, most used first. |
| `wikilinkSpans(body)` | Wikilinks with their positions, skipping code and `%%` comments (including comments over several lines), and marking links inside a `> [!secret]` callout. |
| `linkIssues(vault, path, body)` | A missing note, a title two notes share, a heading or block the target doesn't have (including `[[#Heading]]` in the same note), and a link from a note players can see to a GM-only note, unless it's inside a secret callout. It works on the text being typed, not the saved note. |
| `excerptOf(body, anchor?)` | The first lines of a note or of one section, for hover cards. |

### Editor (`apps/desktop/src/write`)

| Module | Contents |
|---|---|
| `links.ts` | One completion source handles every case: `[[` (notes, with alias matches written as `[[Title\|alias]]`), `![[` (images first, then notes), `[[Note#` (headings), `[[Note#^` (block ids), `[[Note\|` (title and aliases) and `#tag` after a space. Accepting writes `]]` only when it's missing, and puts the cursor after the link. Rows show the type's colour dot, a GM badge, the folder, and the note's first line in the info panel. The last row is *Create "…"* when no title matches exactly. `linkHealth` underlines missing links (red dashed) and shared titles (yellow wavy), and puts 🔒 after links to GM-only notes. It re-checks when the vault changes, so a link resolves as soon as its note exists. `linkAtPoint` finds the link under the pointer. |
| `LinkCard.tsx` | The hover card. For a missing note it offers *Create note…*. For a missing heading it names the heading. For a shared title it lists the notes, and choosing one rewrites the link to point at it. For a GM-only note it warns that players will see only the link text. For notes that exist it shows the title, type, GM badge, the opening lines (from the heading, for a `#heading` link) and *Open*. |
| `TextView.tsx` | Adds completion, link health and pointer tracking to the editor, and hovering in the preview. Problem cards show on a plain hover. Previews need Ctrl in the source pane, so typing isn't interrupted, and show on a plain hover in the preview. The card opens after 400 ms and closes when you type. It keeps the session's recently opened notes for ranking. |

### App

- `NewNoteRequest` gains `name` (the dialog starts with it), `stay` (the current note stays selected after creating) and `onDone` (gives the editor its focus back).
- The guessed type is the type last used for a note made from a link. Otherwise it's the commonest type in the current note's folder. The folder is wherever most notes of that type live.
- `render.tsx` marks preview links with `data-heading` and missing links with `data-missing`, for the hover card.

## Checked

- **Core:** 8 new tests in `phase9c.test.ts`. They use the sample world for ranking, link health and tags, and small in-memory vaults for shared titles. `npm test`: 146 tests, 146 pass. `tsc` is clean for core and desktop.
- **Web build at 1600 × 900, *House Aldor*:**
  - `[[gre` listed *Greyford* first, with the city colour dot and "Ford town on the Grey. Grain for Varn." in the info panel. Enter wrote `[[Greyford]]` with the cursor after it.
  - `[[Battle of Greyford#` listed its four headings. Typing `fla` then Enter wrote `[[Battle of Greyford#The flank charge]]`.
  - `[[Kestrel Watch` offered only *Create "Kestrel Watch"*. Enter wrote the link and opened the dialog with the name filled in. The guessed type was *faction*, in *Factions*: the type of the other notes in House Aldor's folder.
    - With the type set to *city* and the folder to *Places*, Create made the note from the City template.
    - The link's red underline went away at once. House Aldor stayed open, with focus back in the editor.
  - `[[Smuggling Ring]]` got the 🔒 marker with its tooltip, and `[[Nowhere Keep]]` the red dashed underline.
  - Hovering *Nowhere Keep* showed the card with *Create note…*. Ctrl+hover on *Smuggling Ring* showed the GM-only warning and the note's opening lines. Hovering *Greyford* in the preview showed its card with the city badge and *Open*.
  - `[[tide` matched Queen Isra's alias and wrote `[[Queen Isra|The Tide Queen]]`. `[[Queen Isra|` listed her title and alias. `#po` offered `port` (4 notes).
- No console errors. The sample notes were restored from git and the new note deleted after testing.

## Deviations and notes

- **The template in the "done when":** the sample world has no place template, only City and Session. The check used the City template, and the type was set by hand, since the guess was *faction*.
- **The 🔒 marker** sits inline after the link rather than in the gutter. It's easier to spot, and it moves with the link when text wraps.
- **Shared titles:** the sample world has none. The underline is covered by core tests, but the card's *pick a note* fix wasn't tried in the browser.
- **Hover cards** have *Open* but not *Open in new tab*, as tabs come in 9e. They show the opening lines, not a separate first image; an image in those lines renders.
- **Ranking by the minimap's map** waits for 9d. For now it ranks by the current note's own space.
- **A bug found while testing:** CodeMirror matches results to a completion source by the function's identity. Creating the source inside the language-data callback made every result look stale, so nothing showed. The source is now created once.
- **Property fields** don't get `[[` completion or the schema-based type guess. Those are in the properties form, outside the Text view's editor.
