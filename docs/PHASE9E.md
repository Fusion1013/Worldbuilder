# Phase 9e report: Writing extras

Date: 2026-12-21. Scope (from [TEXT-EDITOR.md §11](TEXT-EDITOR.md#11-phasing)) covered these extras from §8 and the sidebar from §4.3:

- **The sidebar:** an outline with section moves, backlink context lines, unlinked mentions with Link, and the note panel's other sections.
- **The preview:** a player preview built on `stripForPlayers`, and ticking tasks.
- **Images:** paste and drop.
- **Tabs:** open-note tabs with keeping (pinning) and back and forward history.
- **Writing comforts:** focus mode, typewriter scrolling, spellcheck, a selection word count, text size, and a themed search panel.

*Done when:*
- **Unlinked mentions:** those of *Thessa* list the notes naming it without a link, and *Link* fixes one as a single undo step.
- **Player preview:** the preview of *Queen Isra* hides the *GM only* block. It shows the Session 5 block only under a lens at Session 5 or later. It matches the player window under the same lens, which a core test checks by comparing `stripForPlayers` with the player vault.
- **Images:** a pasted screenshot lands in the attachments folder and shows in the preview.
- **Tabs:** they survive reopening the vault.

**All pass** in the web build with the sample world, at 1600×900. The sample world needed one sentence added for the first check (see "Sample world"). The native window was not run.

## What was built

### Core (`packages/core/src/writing.ts`)

| Function | Does |
|---|---|
| `sectionsOf(body)`, `sectionAt(body, line)` | Headings with the lines their sections cover. A section runs to the next heading of the same or a higher level. |
| `moveSection(body, line, before)` | The changes that move a section, with its subsections, before another line or to the end. It keeps a blank line between sections. It returns null for a move into the section itself. |
| `backlinkLines(vault, path)` | For each note linking here, the lines that do it, cut to about 140 characters around the link. |
| `proseMask(body)` | The body with code, comments, links, URLs, tags and inline fields blanked out. The length is unchanged, so offsets still match. |
| `namesOf`, `unlinkedMentions(vault, path)` | Other notes naming this one by title or alias, as a whole word and in any case, in their prose. Templates are skipped, and so is a note's own title heading: *Fire of Thessa (717)* doesn't count as mentioning Thessa. |
| `linkMention(vault, mention, path)` | The change that turns a mention into `[[Title]]`, or into `[[Title\|as written]]` when the case or the alias differs. |
| `stripForPlayers(vault, path, body, lens)` | The body as players see it under a lens, from the same `Redactor.redactBody` that builds the player vault. It reports how many secret blocks and comments were left out, and whether players don't know the note at all. |
| `taskLines`, `toggleTask(body, line)` | Task lines outside code, including tasks in quotes, and the change that ticks or unticks one. |
| `attachmentFolder(setting, notePath)`, `attachmentName(...)` | Where a pasted image goes, from Obsidian's `attachmentFolderPath`: `/`, `./`, `./sub` or a folder. If that's unset, it goes in `Attachments`. The file gets the first free name, such as `Greyford 1.png`. |
| `applyChanges(text, changes)` | Applies offset changes to a string, for tests and for the Link fix. |

### Desktop

- **`WriteSidebar.tsx`:**
  - **Folding:** under the minimap, Properties, Outline, Links, Unlinked mentions and *Timeline, shape and players* each fold. The folded state is saved in `TextPrefs.folds`. Mentions and the note sections start folded.
  - **Outline:** the current section is highlighted. A click puts the cursor on the heading and scrolls to it. Dragging a heading onto another moves the whole section before it, and a *Move to the end* target appears while dragging. The move is one CodeMirror transaction, so it's one undo step.
  - **Unlinked mentions:** they're grouped by note, with the match highlighted. **Link** runs one `setBody` mutation labelled *Link Thessa in Saltcliff*.
- **`NotePanel.tsx`:**
  - `sectionsOnly` renders just the battle, reveals, timeline and shape sections. The write sidebar reuses them this way rather than through a split into separate components.
  - `NoteLinks` gains `context`, which shows each backlink with the lines that link here, with `[[…]]` shown as plain text.
- **`TextView.tsx`:**
  - **👁 player preview:** it renders `stripForPlayers` of the text being typed under the Players menu's lens. A banner says what was left out, and a note players don't know shows *Players don't know about this note*.
  - **Ticking tasks:** ticking a box in the preview ticks the right line in the source. The box is matched by its position among the block's task lines.
  - **Pasting and dropping:**
    - Pasting or dropping images writes them with `vault.writeAsset` and inserts `![[name]]`.
    - Dropping a note from the list inserts `[[Title]]` at the drop point.
    - The attachment folder setting is read from `.obsidian/app.json` once.
  - **New tabs:** Ctrl+click on a link in the source, in the preview, on the minimap, or *Open in new tab* on the hover card, opens it in a new tab.
  - **Where you left off:** each note's cursor and scroll position are kept for the session, so switching tabs comes back to the same place.
  - **Aa menu:** focus mode, typewriter scrolling, spellcheck, and text size from 10 to 28 px. Ctrl+= and Ctrl+- change the size in the editor. All are saved in `TextPrefs` except focus mode.
  - **Selection word count:** the header shows *12 of 142 words* while text is selected.
- **`tabs.tsx`:**
  - **Following the selection:** the `useTabs` hook makes the active tab follow the selected note. A new note replaces the active tab, and each tab keeps back and forward history. If the active tab is kept, the note opens in a new tab after it. A note already open in a tab switches to that tab.
  - **Keeping:** Ctrl+click opens a kept tab. Double-clicking a tab keeps it or lets it go. A tab that isn't kept shows its title in italics.
  - **Keys:** Alt+← and Alt+→ go back and forward, in the capture phase, because CodeMirror binds Alt+← on Windows. Ctrl+W closes a tab, and Ctrl+Tab, Ctrl+PageDown and Ctrl+PageUp cycle. A middle click also closes a tab.
  - **Saving:** tabs are saved per vault, and tabs whose notes are gone are dropped.
- **`comfort.ts`:** focus mode's dimming, which fades every line outside the cursor's paragraph. While focus mode is on, the app hides the toolbars, the Explorer, the sidebar and the banners. F11 toggles it and Esc leaves it.
- **Styles:**
  - The search panel (Ctrl+F) uses the app's colours.
  - Typewriter mode pads the bottom of the text by 45% of the window, so the last lines can come up to the middle too.

## Sample world

The sample world had no unlinked mention of Thessa: every "Thessa" outside a link is in another note's own title heading, and "Thessan" isn't the same word. One sentence was added to `Places/Saltcliff.md`: *"Its keepers row the mail across to Thessa twice a week."* It's the mention the done-when check links.

## Deviations from the design

- **NotePanel's sections aren't split into components.** A `sectionsOnly` mode reuses them in place, with no behaviour change to the note panel.
- **Image undo:** the pasted file isn't part of the undo step. Undo removes the `![[…]]` text, and the file stays in the attachments folder. The vault has no undo for binary files; the asset manager offers Reset instead.
- **Dataview:** it renders in the preview as it did before. The design's View-menu switch for the source pane's Dataview widget wasn't added, since the Text view's source never had the widget.
- **Ctrl+0** stays 9b's *Normal text*, so there is no Ctrl+0 to reset the text size. Use the Aa menu.
- **Ctrl+W and Ctrl+Tab in a browser** go to the browser (the web build), which won't give them to the page. The native window gets them. Ctrl+PageUp and Ctrl+PageDown are there as well, and the tab strip's × and clicks always work.

## Checks

- `npm test` in packages/core: 156 pass. The 9 new tests in `phase9e.test.ts` cover:
  - **Sections and moves:** section ranges, and moves up, to the end, and of the last section.
  - **Links:** backlink lines, and unlinked mentions skipping links, code, comments, tags, partial words, templates and title headings, with the Link fix.
  - **Player preview:** `stripForPlayers` equals the player vault's body for every sample note under three lenses (everything, Session 0, and Session 2 with *leave out what follows*). *Queen Isra* is checked under Session 4 and Session 5.
  - **Tasks and images:** task toggling, including in quotes and not in code, plus attachment folders and names.
- `tsc --noEmit` is clean for packages/core and apps/desktop.
- Web build, sample world:
  - **Unlinked mentions:** *Thessa* lists Saltcliff. *Link* wrote `[[Thessa]]` to disk with the undo label *Link Thessa in Saltcliff*, and Undo put the text back and the mention back in the list.
  - **Player preview:** *Queen Isra* as of Session 5 showed the twin block as *Revealed*, without the GM-only block or the comment ("1 secret block and 1 comment left out"). As of Session 4, both secret blocks were left out.
  - **Image paste:** a pasted PNG became `Attachments/Queen Isra 1.png`, `![[Queen Isra 1.png]]` was inserted, and the image showed in the preview.
  - **Tabs:**
    - Ctrl+click on `[[Varn]]` opened a kept Varn tab.
    - Opening Greyford from the kept tab added a tab after it. Opening Aldor replaced Greyford, and Alt+← went back to Greyford.
    - After a reload, the three tabs and the active one came back.
    - Closing a tab left the active note open.
  - **Outline:** a click jumped to line 8. Dragging *Rout* onto *Crossing at dawn* moved the section with its text, and one Undo restored the order.
  - **Tasks:** ticking the second of two tasks in the preview wrote `- [x]` on the right line.
  - **Focus mode:** F11 hid the panels and dimmed the other paragraphs, and Esc left it. Selecting a word showed *1 of 142 words*.
  - **Text size:** the Aa menu and Ctrl+- changed both panes' size, and it was saved.
  - **Spellcheck:** the toggle changed the editor's `spellcheck` attribute.
  - **Typewriter scrolling:** it brought line 12 to the middle of the pane (0.49 of its height, against 0.78 without).
  - **Folded sections:** *Timeline, shape and players* showed the battle button and timeline.
  - **Dropping a note:** a note dropped from the list inserted `[[Varn]]`.
  - **Search panel:** Ctrl+F opened it in the app's colours.
  - No console errors.
  - Afterwards the sample world was put back, apart from the Saltcliff sentence, and the test image was deleted.
- **Not checked:**
  - Dragging a real file from the desktop, as opposed to a paste event dispatched from script.
  - Ctrl+= from the keyboard: the browser tool can't send page-zoom keys, so the + button and a dispatched Ctrl+- were used.
  - The native window's Ctrl+W and Ctrl+Tab.

## Known limitations

- Unlinked mentions scan the whole vault when the section opens and after each change, which takes about 50 ms with the sample world. A large vault may want this to run less often.
- A mention snippet highlights the first match on its line, even if the mention is a later one.
- The outline's drag is HTML5 drag and drop. There's no keyboard way to move a section yet.
- Tabs remember the cursor and scroll only for the session. After a restart, a tab opens at the top.
