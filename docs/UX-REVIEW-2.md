---
title: Worldbuilder — UX review 2
status: draft
version: 0.1
date: 2026-12-24
tags: [ux, review, worldbuilder]
---

# Worldbuilder — UX review 2

> A review of the whole app after docking, relations, the Workbench, the Almanac, planes, languages and link-safe rename. It follows [UX-REVIEW.md](UX-REVIEW.md) (2026-12-20). [§11](#11-what-became-of-the-first-review) says which of those items are done.
>
> Each item gives the **issue** and the **suggested fix**, with a priority:
> - **P1**: can lose or change work without the user noticing, or hurts most sessions.
> - **P2**: friction a regular user meets often.
> - **P3**: polish.
>
> The full list, in a suggested order, is in [§10](#10-all-suggestions-in-order).

## In short

The app can do nearly everything a worldbuilder needs, and its panels are well made one by one. The problems are in what surrounds them. In order of importance:

1. **Work can be changed or lost silently.** Dragging the map can move a city and save it. Esc in Types or Calendars throws away unsaved edits. A mistyped type creates a new type.
2. **Too much of the window goes to controls.** At 1280 × 720 the map gets 59 % of the window's height. The time bar repeats under every panel that uses time.
3. **Features are hard to find.** There are 17 panels in one flat menu, no command palette, no shortcut list and no help.
4. **The long Inspector slows down the most common task.** For a full note it is 3.7 screens tall, with links at the very bottom.

## The three questions

### 1. Is the GUI intuitive? Is it clear where things are and what they do?

**Partly.** The three-column default (list, map, details) is easy to understand, and the Workbench, Almanac, Languages list and Export dialog explain themselves. These get in the way:

- The same word means different things. *Map* is a layout, a panel and a picker. *Window* is the panel menu and also how long history stays on the map. *History* is edit history and world history ([1.2](#12-the-layout-button-looks-like-a-map-menu-p2), [1.3](#13-one-word-several-meanings-p3)).
- Several controls have no label (*Hide / Dim*, **S**, the edit tools), so the user has to hover to learn them.
- Hidden panel tabs are close to unreadable (contrast 2.3:1).

### 2. Can users do everything they need? Where is the friction?

**Nearly everything, yes.** What is missing is small: duplicating a note, actions on folders, making a note from a broken link in the Inspector, and a guided start for an empty vault. The friction is mostly in *creating*, *finding* and *trusting*: new notes land in the vault root, the switcher can put the wrong note first, and edits happen with little feedback.

### 3. Is the window layout intuitive and easy to use?

**The docking works well; the defaults don't use it well.** Tabs, splits and saved layouts behave as expected. But opening several panels piles them into one group until the active tab is out of sight. Controls also take a fixed amount of space however small the panel is, so split views become very cramped.

## How this was reviewed

- **Used by hand** in the web build, on *copies* of Erathis (332 notes), Avasar (517 notes) and a one-note vault, at 1600 × 900 and 1280 × 720.
- **Opened:** every panel in the Window menu, all six Workbench tabs, five of the eight Language editor tabs, the battle view, the Types, Icons, Calendars and Environment windows, New note, Export map, the Players menu and player preview, and split maps.
- **Causes** were then looked up in the source where an item names one.
- **Not tested:** the native Tauri window, pop-out windows, the player window itself, the canvas and GEDCOM imports, and painting with the map tools. Items about these come from the source and say so.

---

## 1. Layout and top bar

### 1.1 The time bar repeats under every panel (P1)

**Issue.** Map, Table, Graph, Calculators and Timeline each draw their own full time bar: two rows of controls and a histogram, about 110 px. With Table above Timeline, two identical bars showed the same date, and only four table rows were left. The built-in *Map + Timeline* layout has the same problem, and the Timeline already has a time axis of its own.

**Suggested fix.** One time bar for the whole window, docked at the bottom, one row high, with the histogram as the scrubber. Move Window, Sync and Bookmarks into a **⋯** menu. A panel shows a small date control of its own only when its date is *not* synced to the main one. Let the user collapse the bar.

### 1.2 The layout button looks like a map menu (P2)

**Issue.** The layout button shows only the layout's name, so by default it reads **Map ▾**, between *Window ▾* and *Players ▾*. Nothing says it is about layouts. After any change it reads *Map\**.

**Suggested fix.** Label it **Layout: Map ▾**, with a layout icon. Replace the asterisk with *(changed)*, and put *Save changes* and *Go back to saved* at the top of the menu.

### 1.3 One word, several meanings (P3)

**Issue.**

| Word | Used for |
|---|---|
| Map | A layout, a panel, a picker in the map bar, a view of the Graph |
| Window | The panel menu, and how long events stay on the map |
| History | Undo steps (top bar), contradictions in dates (Checks) |
| Outline | A panel that is mostly minimap and properties |

**Suggested fix.** Rename the time bar's *Window* to **Show events for…**, the top bar's *History* to **Edit history**, the Checks tab to **Dates**, and the *Outline* panel to **Writing sidebar**.

### 1.4 17 panels in one flat list (P2)

**Issue.** The Window menu lists 17 panels in no visible order, with no descriptions. *Languages* and *Language editor*, or *Inspector* and *Locality*, are hard to tell apart. Only *Text* shows a shortcut.

**Suggested fix.** Group them with headings: **Explore** (Explorer, Map, Timeline, Table, Graph), **Write** (Text, Writing sidebar, Inspector), **World** (Almanac, Languages, Calculators), **Improve** (Workbench, Checks), **Map tools** (Map features, Locality). Add a one-line description to each.

### 1.5 The filter bar is always there, and its scope is unclear (P2)

**Issue.** The filter bar takes a full row in every layout, including Text, Almanac and the Language editor, where it does little or nothing. It has two text boxes (*Text* and *Query*) and an unlabelled *Hide / Dim* switch.

**Suggested fix.** Fold it into one **Filter** button in the bars of the panels it affects, showing the active filters as removable chips. Use one box that accepts either text or a query. Label the switch *Others: hide / dim*, and show it only when a filter is on.

### 1.6 Opened panels pile up until the active tab is hidden (P2)

**Issue.** Inspector, Map features, Locality, Outline, Languages, Checks and Edit history all open in the right-hand group. From the fourth tab on, the active one is cut off or moved into a small *⌄ 2* menu. With Checks open, no title showed at all.

**Suggested fix.** Always scroll the active tab into view. Shrink the other tabs to icons with tooltips when space runs out. Don't open *Map features* and *Locality* by default: show them when the user starts editing or inspecting.

### 1.7 Hidden tabs are nearly unreadable (P2)

**Issue.** Titles of tabs that aren't in front measure 2.3:1 contrast (dark grey on near-black). The accessibility minimum is 4.5:1. There is still no light theme.

**Suggested fix.** Use the normal muted colour for these tabs, and check it against 4.5:1. Move colours into theme variables so a light theme can follow.

### 1.8 The right column is empty until something is selected (P2)

**Issue.** Nearly a third of the window says only *Pick a note in the list or on the map.* It is the first thing every session shows.

**Suggested fix.** Show a **start page** there: recently edited notes, today's three Workbench questions, the Checks count, and unplaced notes. All of these already exist in other panels.

---

## 2. Safety and feedback

### 2.1 Dragging the map can move a place and save it (P1)

**Issue.** Markers can be dragged without turning on Edit. In the test, an ordinary drag that began on *Brannock* moved it about 240 km and saved the new coordinates. The only sign was *Move Brannock* in small text in the bottom corner. The Inspector then opened **Aldor**, the region under the cursor, so attention went to the wrong note. Dragging is also how the map is panned, so this is easy to do by accident.

**Suggested fix.** Allow moving markers only in Edit mode, or with a modifier key held. In view mode, a drag that starts on a marker pans the map. After a move, keep the moved note selected and show a message on the map: **Moved Brannock 240 km · Undo**.

### 2.2 Esc or a click outside discards unsaved settings (P1)

**Issue.** In **Types** and **Calendars**, pressing Esc or clicking outside the window closes it and drops all unsaved changes without asking. Both were confirmed. Types does ask when you switch to another type, so the user expects protection. Influences, in the Calendars window, keeps an unsaved draft in the same way.

**Suggested fix.** When there are unsaved changes, ask *Save, Discard or Keep editing*, and ignore clicks outside. Better still, save each field as it changes, as the Inspector does, and rely on Undo.

### 2.3 A mistyped type creates a new type (P1)

**Issue.** Creating a note with the type *charactr* works without a warning. The note gets an unknown type with no fields, no template and its own colour, and it won't appear with the characters in Table, Coverage or filters.

**Suggested fix.** Use a real type picker with colours and icons. For an unknown name, offer *Did you mean character?* and an explicit **Create type "charactr"**. Do the same for the `type` row in the Inspector.

### 2.4 Messages stay forever and are easy to miss (P2)

**Issue.** Messages appear in small text at the bottom right and stay until the next one. *Undid: Create Test Person* was still there many actions later, so it is unclear what is new. Errors use the same place and size.

**Suggested fix.** Use short pop-up messages that fade after about 5 seconds, with an **Undo** button for edits. Keep errors until they are dismissed.

### 2.5 Browser pop-ups for everyday actions (P2)

**Issue.** About 30 places still use the browser's `confirm`, `prompt` and `alert`: deleting a note, saving a layout, and in the battle editor naming a unit, an area, an arrow, a moment or a point. They block the app and can't check what is typed, so a wrong time means a second pop-up.

**Suggested fix.** Add one in-app dialog and one small form that opens where the user clicked. Replace *Delete?* confirmations with *Deleted Varn · Undo*, since the delete can be undone.

### 2.6 A delete button beside every property (P3)

**Issue.** Each property row has a permanent **×**, including `type`, `space` and `coords`. Removing one of those makes a note lose its fields or vanish from the map with one click. The buttons also add about 15 controls to a typical note.

**Suggested fix.** Show the × on hover or focus. For `type`, `space` and `coords`, move it into a row menu with a clear name, such as *Take off the map*.

### 2.7 The status bar counts wrongly (P3)

**Issue.** Avasar shows *26 of 25 places shown*. The two numbers come from different sets: places at the current date, and places with fixed coordinates. *517 notes indexed in 311 ms* is of no use to a writer.

**Suggested fix.** Count both from the same set, and show only *3 places hidden by filters* when that is true. Replace the indexing time with the current map and date.

---

## 3. Finding and creating notes

### 3.1 No command palette and no shortcut list (P1)

**Issue.** There are at least 25 shortcuts, and most appear only in tooltips or in the hint on the map. The README lists only a handful. Imports, Compare dates, Player preview and starter types can each be reached from just one menu.

**Suggested fix.** Add **Ctrl+P** for commands: every panel, tool, layout, import and setting, with its shortcut. Build a **?** shortcut sheet from the same list. This is the biggest single improvement for speed, and every later feature gains from it.

### 3.2 New notes land in the vault root (P1)

**Issue.** The **+** button always suggests the vault root, even with a folder open, and choosing the type *character* doesn't change that. The rule that picks the right folder exists: links in the text, wanted notes and Coverage use it. The **+** button and right-click on the map don't.

**Suggested fix.** Use the same folder rule everywhere (pass `folderFor` in [ExplorerPanel.tsx](../apps/desktop/src/workspace/panels/ExplorerPanel.tsx) and [MapPanel.tsx](../apps/desktop/src/workspace/panels/MapPanel.tsx)). If a folder is selected in the Explorer, start from that one.

### 3.3 The Explorer doesn't show the current note (P2)

**Issue.** Opening a note from the map, the switcher or a link leaves the list as it was. With folders closed, the note isn't visible anywhere in it. After a reload, all folders are closed again.

**Suggested fix.** Open the folders down to the selected note and scroll to it, with a setting to turn this off. Remember open folders per vault.

### 3.4 The Explorer can't be used from the keyboard (P2)

**Issue.** The list is announced as a tree, but the arrow keys do nothing. Clicking the **Search** tab doesn't put the cursor in the search box, so the first letters typed go nowhere (Ctrl+Shift+F does it correctly).

**Suggested fix.** Up and down to move, left and right to close and open, Enter to open, F2 to rename. Focus the search box when its tab opens.

### 3.5 Folders have no menu, and notes have a short one (P2)

**Issue.** Right-clicking a folder does nothing. A note offers only Rename, Open in the Text view and Delete. New folder, duplicate, and selecting several notes aren't available.

**Suggested fix.** Folders: *New note here*, *New folder*, *Rename*. Notes: add *Show on map*, *Duplicate*, *Move to…*, *Copy link*. Allow several to be selected for moving, deleting or setting a property.

### 3.6 The switcher ranks by title length (P2)

**Issue.** Typing *Havdal* and Enter opens *Havdal - City map*, not the city *Havdal, City of Pearls*. Titles that start with the search text are ranked by length alone. With nothing typed, it lists the first 30 notes in alphabetical order.

**Suggested fix.** Among good matches, rank by how recently the note was opened and how many notes link to it, and put maps and templates lower. With nothing typed, show recent notes. If nothing matches, offer **Create "Havdal"**.

### 3.7 Broken links in the Inspector are dead ends (P2)

**Issue.** Under Links, a link to a missing note is plain text. The Text view and the Workbench can create the note; the Inspector can't.

**Suggested fix.** Make it a button that opens New note with the name, type and folder filled in, as the Workbench's *Wanted* tab does.

### 3.8 New note asks for too little (P3)

**Issue.** After creating a city, the user has to look for region and population in the long Inspector. The dialog closes after each note, which is slow when adding ten villages.

**Suggested fix.** Show the type's *expected* fields (already defined for the Workbench) in the dialog, and add **Create and add another**.

### 3.9 An empty vault gives no way in (P2)

**Issue.** A new vault opens on an empty grid with all the controls showing. Its only type is *note*. The 47 starter types are behind *World ▾ → Types → Add starter types*, and nothing points there. The welcome screen offers only *Open vault folder…*.

**Suggested fix.** Show a short checklist in the empty right column: *add starter types, add a map image, place your first note, set the calendar*. Add *Recent vaults* and *Open the sample world* to the welcome screen.

---

## 4. Inspector and properties

### 4.1 The Inspector is one very long page (P1)

**Issue.** For *Havdal, City of Pearls* the Inspector is 2,692 px tall in a 729 px panel: 3.7 screens. Every property comes first, then the whole text, then Timeline, Environment, Population, Shape, Relations and Links. To see what links to the city, the user scrolls to the end. Nothing can be collapsed, though the Outline panel shows some of the same content in sections that can.

**Suggested fix.**
- Use collapsible sections, as the Outline panel does, and remember which are open.
- Order them by use: summary, key properties, relations and links, timeline, then the rest.
- Keep a row of section links at the top (*Properties · Text · Links · Timeline*).

### 4.2 Set and empty properties are mixed together (P2)

**Issue.** Rows without a value (*languages*, *name-meaning*, *secret-agenda* and others) follow the filled ones at full height. A short note shows more empty rows than real ones.

**Suggested fix.** Show filled and expected fields. Put the rest behind **+ Add field ▾**, with search and the field's description.

### 4.3 Property names are raw file keys (P2)

**Issue.** The form shows `fc-date`, `fc-end`, `map-kind`, `name-lang` and `bounds [[0, 0], [2330, 2100]]`. Table headers do the same.

**Suggested fix.** Give schema fields a display name (*Founded*, *Ended*, *Name's language*) and show the raw key in the tooltip. Show bounds as width and height.

### 4.4 Two editors for the same text (P2)

**Issue.** The Inspector contains a full, smaller Markdown editor. The Text view has a better one with a toolbar and preview. In Avasar the Inspector's editor mostly shows raw infobox markup.

**Suggested fix.** Show the *rendered* text in the Inspector, cut to a few lines, with **Edit** (Ctrl+Shift+E) to open the Text view at that place.

### 4.5 Links in text properties show as code (P3)

**Issue.** Text fields that contain links show `[[Merstur - the Unbroken Tide]]` or `[[Saxum Sovereignty Overview|Saxum Sovereignty]]` as typed, and they can't be clicked.

**Suggested fix.** Show them as links until the field is being edited, as Table cells already do.

---

## 5. Map

### 5.1 A finished journey blocks the capital (P1)

**Issue.** In Erathis at the present date, clicking the capital *Varn* opens *The Glass Road*, a journey that ended there earlier that year. Journeys stay on the map for a while after they end, and their round marker sits on top of the city and takes the click. Its tooltip shows today's date, though its own page says *not there on 15 Rainmoon 1040*.

**Suggested fix.** Stop drawing the travellers' marker once the journey has ended, and keep only the fading line. When several things are under the cursor, places win over journeys, and a second click or a small list reaches the others.

### 5.2 Controls crowd out the map (P1)

**Issue.** At 1280 × 720 the top bar, filter bar, tabs, map bar, time bar and status bar leave the map 427 of 720 px in height. Over the map there are also a row of buttons, a three-line hint and, on battle dates, one playback bar per battle, which covers the hint. With *Side by side*, the first map's bar wraps to five rows.

**Suggested fix.** With [1.1](#11-the-time-bar-repeats-under-every-panel-p1) and [1.5](#15-the-filter-bar-is-always-there-and-its-scope-is-unclear-p2) most of the space comes back. Also: collapse the hint to a **?** after the first few sessions, merge the battle bars into one *2 battles today ▾*, and use icon-only buttons in narrow panels.

### 5.3 The useful layers are hidden under "More" (P2)

**Issue.** **Layers ▾** holds types, labels and portals. The larger overlays (Links, Relations, Environment, Languages) are separate checkboxes, and at common sizes they are hidden under *More*. At 1280 px, *Layers* itself is hidden there too.

**Suggested fix.** One **Layers** panel with two parts: *Overlays* (Links, Relations, Environment, Languages, Portals, Ranges) and *Note types*. Add *All / None*, and *only this one* on a row. Keep this button visible at every width.

### 5.4 The map doesn't refit when its panel changes size (P2)

**Issue.** The map fits its panel when it loads, but not after a layout change or a resize. Going from *Map + Timeline* back to *Map* left Avasar's map at about a third of the panel's width.

**Suggested fix.** Refit on resize as long as the user hasn't panned or zoomed. Otherwise keep the same centre and visible area.

### 5.5 Right-click opens a dialog straight away (P2)

**Issue.** Right-clicking the map opens the New note dialog at once. There is no menu, so inspecting, measuring or copying coordinates from a point isn't offered. The only hint that right-click does anything is in the hint text.

**Suggested fix.** A menu: *New note here*, *Place an existing note…*, *Inspect*, *Measure from here*, *Copy coordinates*. Add a visible **+ Place** button beside *Inspect*.

### 5.6 No list of notes that aren't placed yet (P2)

**Issue.** Notes that could be on the map but have no coordinates can't be listed. A tray of unplaced notes exists, but only inside the Relations overlay.

**Suggested fix.** Reuse that tray as an *Unplaced* group in the Explorer, with a count, and drag from it to the map.

### 5.7 Edit tools are 16 icons without names (P3)

**Issue.** In Edit mode the tool rail has 16 icon buttons. Brush, line brush, lasso, wand and reshape are hard to tell apart. In *Map features*, the **S**, lock and dot buttons on each layer are just as unclear.

**Suggested fix.** Add short names under the icons (with a setting to hide them), show the shortcut letter in the corner, and group the tools as *Select, Draw, Paint, Cut, Measure*. Replace **S** with *Only*, and the dot with an eye icon.

---

## 6. Time, Timeline and Almanac

### 6.1 No keyboard control of time (P2)

**Issue.** Space plays a battle, but not the world's timeline. Stepping by day, month or year needs the mouse.

**Suggested fix.** Space to play and pause, `,` and `.` to step, `Home` for the present, when the map or Timeline has focus.

### 6.2 Opening a battle moves the world's date (P2)

**Issue.** Opening *Battle of Greyford* moved the time cursor from 1040 to 1037 and left it there after the battle was closed and the app reloaded. Map, Table and Graph then showed the world three years earlier, with no message.

**Suggested fix.** Restore the previous date and map when the battle closes. Where the date must change, say so with a way back: *Now showing 1037 · Back to 1040*.

### 6.3 The Almanac leaves half its panel empty (P3)

**Issue.** At 1600 × 900 the month fills the top half and nothing uses the rest, while day cells cut names off (*The Moon G…*). A long event repeats its name in each cell (*Session 5* ten times).

**Suggested fix.** Let the month grid fill the height. Draw events that last several days as one bar. Use spare space for *Coming up*: the next festivals, eclipses and sessions.

---

## 7. Table and Graph

### 7.1 Table starts on the wrong type with too many columns (P2)

**Issue.** Table opens on the type with the most notes. In Avasar that is *entry*, with **90 columns** shown, so the user always has to change the type first.

**Suggested fix.** Start with the type of the selected note, then the last one used. Show at most eight columns to begin with, expected fields first, and remember the choice per type.

### 7.2 Editing in Table is hidden, and one cell at a time (P2)

**Issue.** Cells are edited by double-click, which only a tooltip mentions. Arrow keys don't move between cells, and a value can't be set on several notes.

**Suggested fix.** Work as a spreadsheet does: arrows to move, Enter to edit, Tab to go on. Allow several rows to be selected and *Set property…* for all of them, as one undo step. This is the fastest way to fill the gaps that the Workbench finds.

### 7.3 The first Graph is unreadable (P2)

**Issue.** In Avasar the Graph opens with 462 notes and 1,151 relations, 725 of them just mentions in text. No label can be read at that zoom. The bar then reports *26273 crossings, 7831 under cards*, which means nothing to the user.

**Suggested fix.** Start **around the selected note**, two steps out, with *mentions in text* off. Offer *Show everything* as a choice. Remove the crossing counts.

---

## 8. Workbench, Checks, Calculators and settings

### 8.1 Checks leaves out units and context (P3)

**Issue.** Checks says *Coral Reach is a port 160 from the coast or a river* and *Silver Vein starts 7.7 short of The Highroad*, with no unit. The button on the map says *Checks (28)*, and 22 of those are under Relations, not about the map.

**Suggested fix.** Show units. Split the map's badge into *6 on this map*, and list the rest under *Whole world*. Add *Ignore* for deliberate exceptions, as the Workbench has.

### 8.2 Workbench and Checks are separate places for one question (P3)

**Issue.** Both answer *what should I fix or write next?*, but one opens in the centre and the other in the right column. They are joined only by a small link.

**Suggested fix.** Make Checks a tab of the Workbench (*Problems*), and keep the map's button as a shortcut to it.

### 8.3 The calculator ignores the selected note, and lists things that don't exist (P3)

**Issue.** Calculators opened on *No note (free calculation)* with an example population of 2,500. *Army supply*, *Trade routes* and *Taxes and levies* are listed as *later*, and *Icons* mentions icon packs the same way.

**Suggested fix.** Start with the selected settlement if there is one. Remove unfinished entries until they work.

### 8.4 World settings are four different windows (P3)

**Issue.** Types, Icons, Calendars and Environment each have their own window. They differ in how they save, in where Close is (a button at the top, a button at the bottom, a ×), and in how they look. The Types form uses unexplained short headings (*SYM.*, *EXP.*, *Quick fields*, *Paint inside*).

**Suggested fix.** One **World settings** window with a list on the left, one way of saving, and one place for Close. Write the headings out, with a line of help under each. Move the two imports into an *Import* menu.

---

## 9. Players, battles and languages

### 9.1 It's not obvious when players can see the screen (P1)

**Issue.** While a player window is open, the only sign is a small **●** in the *Players* button. The window follows the GM's map, zoom and date by default. The code sends the world map in place of maps players don't know about, but there is no quick way to hold the picture. *(From the source: the player window was not opened.)*

**Suggested fix.** Show a clear **Live to players** badge in the top bar with a **Hold** button and shortcut. When the app holds back something GM-only, say so in the badge: *Players see: world map*.

### 9.2 The Players menu explains secrets in code (P3)

**Issue.** The menu describes secrets with a paragraph of file syntax (`secret: true`, `> [!secret]`, `%% comments %%`).

**Suggested fix.** Show counts instead, such as *7 notes hidden from players*, each opening a list, and move the syntax to a help page. Add **Hide from players** to a note's menu, so nobody has to type the key.

### 9.3 The battle view is squeezed (P2)

**Issue.** The battle opens as a tab between the Explorer and the Inspector, and gives over half its width to the story. At 1600 px the battlefield is a third of the window, and unit labels overlap until they can't be read. While editing, the map gets about 260 px of height. *Map features*, *Locality* and the filter bar stay, though they have no use here.

**Suggested fix.** Add a built-in **Battle** layout that hides the Explorer and the filter bar, with the battlefield on the left and the story and setup on the right. Let the split be dragged. Hide labels that collide, and show them on hover.

### 9.4 Language rules are typed as code (P3)

**Issue.** Grammar forms and sound changes are written as code (`obl pl: -um`, `[0760] a > e / _(C)Ci#`). It suits experts, and the results shown beside it help, but it stops others.

**Suggested fix.** Add a table view for word forms (cases across, endings to type in) and a *When / Changes to / Where* form for sound changes. Both write the same text, which stays available.

---

## 10. All suggestions, in order

Sizes: **S** is a change in one or two components, **M** touches several, **L** deserves a phase of its own.

| # | Suggestion | Area | Priority | Size |
|---|---|---|---|---|
| | **Step 1: stop silent changes and losses** (done 2026-12-24) | | | |
| [2.1](#21-dragging-the-map-can-move-a-place-and-save-it-p1) | Move markers only in Edit mode | Safety | P1 | S |
| [2.2](#22-esc-or-a-click-outside-discards-unsaved-settings-p1) | Ask before dropping unsaved settings | Safety | P1 | S |
| [2.3](#23-a-mistyped-type-creates-a-new-type-p1) | Type picker, warn about unknown types | Safety | P1 | S |
| [3.2](#32-new-notes-land-in-the-vault-root-p1) | Suggest the right folder everywhere | Creating | P1 | S |
| [5.1](#51-a-finished-journey-blocks-the-capital-p1) | Finished journeys don't take clicks | Map | P1 | S |
| [9.1](#91-its-not-obvious-when-players-can-see-the-screen-p1) | *Live to players* badge with Hold | Players | P1 | S |
| | **Step 2: small fixes met every day** (done 2026-12-24) | | | |
| [1.2](#12-the-layout-button-looks-like-a-map-menu-p2) | Name the layout button | Layout | P2 | S |
| [1.7](#17-hidden-tabs-are-nearly-unreadable-p2) | Readable tab titles | Layout | P2 | S |
| [1.6](#16-opened-panels-pile-up-until-the-active-tab-is-hidden-p2) | Keep the active tab in view | Layout | P2 | S |
| [3.3](#33-the-explorer-doesnt-show-the-current-note-p2) | Show the current note in the Explorer | Finding | P2 | S |
| [3.6](#36-the-switcher-ranks-by-title-length-p2) | Better switcher ranking, recent notes, create | Finding | P2 | S |
| [3.7](#37-broken-links-in-the-inspector-are-dead-ends-p2) | Create notes from broken links | Creating | P2 | S |
| [5.4](#54-the-map-doesnt-refit-when-its-panel-changes-size-p2) | Refit the map on resize | Map | P2 | S |
| [6.2](#62-opening-a-battle-moves-the-worlds-date-p2) | Restore the date after a battle | Time | P2 | S |
| [7.1](#71-table-starts-on-the-wrong-type-with-too-many-columns-p2) | Sensible first Table | Table | P2 | S |
| [7.3](#73-the-first-graph-is-unreadable-p2) | Start the Graph around the selected note | Graph | P2 | S |
| [2.7](#27-the-status-bar-counts-wrongly-p3) | Correct the place count | Feedback | P3 | S |
| | **Step 3: speed and space** (done 2026-12-24) | | | |
| [3.1](#31-no-command-palette-and-no-shortcut-list-p1) | Command palette and shortcut sheet | Finding | P1 | M |
| [1.1](#11-the-time-bar-repeats-under-every-panel-p1) | One time bar for the window | Layout | P1 | M |
| [4.1](#41-the-inspector-is-one-very-long-page-p1) | Collapsible, reordered Inspector | Inspector | P1 | M |
| [5.2](#52-controls-crowd-out-the-map-p1) | Give the map its space back | Map | P1 | M |
| [1.5](#15-the-filter-bar-is-always-there-and-its-scope-is-unclear-p2) | One Filter button per panel | Layout | P2 | M |
| [6.1](#61-no-keyboard-control-of-time-p2) | Time shortcuts | Time | P2 | S |
| [3.4](#34-the-explorer-cant-be-used-from-the-keyboard-p2) | Keyboard in the Explorer | Finding | P2 | S |
| [1.4](#14-17-panels-in-one-flat-list-p2) | Group the Window menu | Layout | P2 | S |
| | **Step 4: smoother work on content** (done 2026-12-24) | | | |
| [2.4](#24-messages-stay-forever-and-are-easy-to-miss-p2) | Pop-up messages with Undo | Feedback | P2 | S |
| [2.5](#25-browser-pop-ups-for-everyday-actions-p2) | In-app dialogs | Feedback | P2 | M |
| [4.2](#42-set-and-empty-properties-are-mixed-together-p2) | Hide empty fields | Inspector | P2 | S |
| [4.3](#43-property-names-are-raw-file-keys-p2) | Display names for fields | Inspector | P2 | M |
| [4.4](#44-two-editors-for-the-same-text-p2) | Rendered text in the Inspector | Inspector | P2 | M |
| [7.2](#72-editing-in-table-is-hidden-and-one-cell-at-a-time-p2) | Keyboard and bulk editing in Table | Table | P2 | M |
| [3.5](#35-folders-have-no-menu-and-notes-have-a-short-one-p2) | Fuller Explorer menus, multi-select | Finding | P2 | M |
| [5.3](#53-the-useful-layers-are-hidden-under-more-p2) | One Layers panel | Map | P2 | M |
| [5.5](#55-right-click-opens-a-dialog-straight-away-p2) | Map menu and + Place | Map | P2 | S |
| [5.6](#56-no-list-of-notes-that-arent-placed-yet-p2) | Unplaced list | Map | P2 | S |
| [9.3](#93-the-battle-view-is-squeezed-p2) | Battle layout | Battles | P2 | M |
| [1.8](#18-the-right-column-is-empty-until-something-is-selected-p2) | Start page in the right column | Layout | P2 | M |
| [3.9](#39-an-empty-vault-gives-no-way-in-p2) | First-steps checklist | Creating | P2 | M |
| | **Step 5: polish** (done 2026-12-24) | | | |
| [1.3](#13-one-word-several-meanings-p3) | One word per thing | Wording | P3 | S |
| [2.6](#26-a-delete-button-beside-every-property-p3) | Property × on hover | Inspector | P3 | S |
| [3.8](#38-new-note-asks-for-too-little-p3) | Key fields, *add another* | Creating | P3 | S |
| [4.5](#45-links-in-text-properties-show-as-code-p3) | Links in text fields | Inspector | P3 | S |
| [5.7](#57-edit-tools-are-16-icons-without-names-p3) | Names on the edit tools | Map | P3 | S |
| [6.3](#63-the-almanac-leaves-half-its-panel-empty-p3) | Almanac fills its panel | Time | P3 | M |
| [8.1](#81-checks-leaves-out-units-and-context-p3) | Units and scope in Checks | Checks | P3 | S |
| [8.2](#82-workbench-and-checks-are-separate-places-for-one-question-p3) | Checks inside the Workbench | Checks | P3 | S |
| [8.3](#83-the-calculator-ignores-the-selected-note-and-lists-things-that-dont-exist-p3) | Calculator uses the selection | Calculators | P3 | S |
| [8.4](#84-world-settings-are-four-different-windows-p3) | One World settings window | Settings | P3 | L |
| [9.2](#92-the-players-menu-explains-secrets-in-code-p3) | Secret counts, not syntax | Players | P3 | S |
| [9.4](#94-language-rules-are-typed-as-code-p3) | Tables for forms and sound changes | Languages | P3 | L |

**Step 1 is done (2026-12-24).** It differs from the suggestions above in three places. A folder opened in the Explorer isn't used as the starting folder for a new note: clicking a folder only opens it, so the last one opened would often be the wrong one. The rule now picks the folder closest to the open note, or else the one with most notes of the type, subfolders counted. For things under the cursor there is no list: a place wins, and a second click reaches the journey. Moving a marker has no modifier key, only Edit mode.

**Step 2 is done (2026-12-24).** Where it differs from the suggestions, or settles something they left open:

- **Layout (1.2).** Built-in layouts can't be saved over, so for them the menu offers *Save changes as…* instead.
- **Panels (1.6).** *Map features* and *Locality* open with Edit mode and the Inspect tool, and close again when those are put away. A panel opened from the Window menu stays. Neither counts as a change to the layout.
- **Theme (1.7).** The tabs use the theme's muted colour, 5.7:1 on their background. Only the dock's own colours were moved into variables, not the rest of the stylesheet.
- **Explorer (3.3).** The folders opened along the way stay open. The ⌖ button beside *Expand all* turns following off.
- **Switcher (3.6).** With nothing typed, the most linked notes fill the list after the recent ones. *Create* is also offered below other matches when no name is exactly what was typed.
- **Broken links (3.7).** Link properties and relations have the button too, not only the Links list.
- **Dates (6.2).** Closing a battle goes back to the date and map from before, and offers the battle's date. Opening a map that has its own date says so, with the way back.
- **Table (7.1).** The columns hidden in the old way aren't carried over: each type starts from its first eight.
- **Graph (7.3).** The note in the middle no longer fades the others. A Graph opened before this keeps its settings, and with no note selected it still starts with everything.

**Step 3 is done (2026-12-24).** Where it differs from the suggestions, or settles something they left open:

- **Commands (3.1).** The list takes what the menus offer from the menus themselves, so a new menu item is in the palette too. It also has the saved filters, the bookmarks and the maps. Keys that only do something with the mouse, or only in one panel, are in the **?** sheet but not in the palette. *Add starter types* opens the Types window, where the button is.
- **Time bar (1.1).** The bookmarks, play speed, how long history stays and *Earliest date* are under **⋯**, with which panels follow the date. Only one of the two may have its own date: the Timeline, or the Map, Table and Graph together. A world saved with both apart keeps the map's own date, and the window takes the Timeline's. Hidden, the bar comes back with a click on the date in the status bar. A panel in a window of its own shows the small date control as well, because the bar isn't there.
- **Filter (1.5).** At most three chips fit in a panel's bar; the rest are counted. A map narrower than 480 px shows only the count. Several plain words find notes that have all of them. *Clear all* also turns off the map's own filter.
- **Map (5.2).** The hint is written out for the first four starts, or until it's closed. Controls become icons when the map's bar is under 900 px wide and its tools under 560 px. Side by side, the opened bar still takes several rows, but it is closed to one unless **More** is pressed.
- **Inspector (4.1).** The order is Properties, Relations and links, Timeline, Text, More. *More* holds the environment, population, shape and languages. Which are folded is remembered for every note, not per type.
- **Window menu (1.4).** The *Language editor* is under World and *Edit history* under Improve. Neither was in the suggestion.
- **Time keys (6.1).** Space also pans the map while it's held, so only a short tap plays. The keys are off while a drawing tool is in use, where a dot is part of a length.
- **Explorer (3.4).** Down goes from the search box into the list, and Up goes back. The arrows work in the search results too.

**Step 4 is done (2026-12-24).** Where it differs from the suggestions, or settles something they left open:

- **Messages (2.4).** They stay five seconds, longer while the pointer is on them. Errors stay until closed. Every edit's message has *Undo*. The status bar no longer has messages.
- **Dialogs (2.5).** Deleting a note asks nothing now, because its message has *Undo*. What can't be undone, such as deleting a layout, still asks.
- **Inspector fields (4.2).** Empty fields the type expects are shown too, not only the filled ones. The rest are behind **+ Add field**, which can also make a field that isn't in the type.
- **Display names (4.3).** A field without a `label` gets one made from its key (*Kind of map*, *Part of*). Labels and descriptions are set in **Types**, below each field, and the Table, the Inspector and the players' view use them. The files keep the keys.
- **Text (4.4).** The Inspector shows the text; **Edit** opens the Text view, which is now the only editor.
- **Table (7.2).** Space selects a row, and *Set property…* fills one property for all selected rows as one undo step.
- **Explorer (3.5).** Folders can be renamed but not deleted. Files that aren't notes stay in the old folder. A folder made here and still empty is only remembered by the app, not made on disk.
- **Layers (5.3).** *Links*, *Relations*, *Environment*, *Languages* and *Ranges* moved into the panel, each with its options under it. *Labels* is among the note types.
- **Map menu (5.5).** While previewing as a player it has only *Inspect*, *Measure* and *Copy coordinates*. **Place** also offers notes that are on a map already, and says that they move.
- **Unplaced (5.6).** Listed are notes of the types that extend `place`, without a position or shape at any date. Maps, templates and notes with `map-hidden: true` are left out.
- **Battle layout (9.3).** It isn't one of the stored built-ins: the battle covers the other panels, and closing it brings them back as they were. A battle opens that way until **Battle only** is switched off. Only unit names give way to each other, the larger unit first; names of places and points of interest can still overlap them.
- **Start page (1.8).** *Edited last* goes by the files' own dates, so edits made in Obsidian count too. It isn't shown while previewing as a player.
- **First steps (3.9).** Each step ticks itself, and the list goes when all are done or it's hidden. Working on it turned up a bug: a list of lists was written wrongly, so every new map got settings that couldn't be read. That is fixed. *Open the sample world* copies Erathis to *Documents/Worldbuilder* the first time. The welcome screen's buttons are only in the desktop app, and there they have been compiled but not tried.

**Step 5 is done (2026-12-24).** Where it differs from the suggestions, or settles something they left open:

- **Words (1.3).** *Edit history* is the button for the session's steps, *Dates* the check that was called History, and *Writing sidebar* the panel that was called Outline. Saved layouts keep working.
- **Properties (2.6).** *type*, *space* and the position have no × but a ⋯ menu, which says what taking them out does.
- **New note (3.8).** It asks for at most eight of the fields the type expects. A type that expects nothing asks for nothing more than before.
- **Edit tools (5.7).** Names are on until **Hide names** is pressed.
- **Problems (8.1, 8.2).** The checks are a tab of the Workbench, *Problems*, split into *On this map* and *In the whole world*. The map's button counts only what is on its map. It opens the Workbench beside the map, so the list and the map can be seen together, and every kind of problem can be ignored and brought back.
- **World settings (8.4).** One window with *Types*, *Icons*, *Calendars* and *Environment*. Types and Calendars keep their **Save**, since half a type or calendar shouldn't be written; Icons and Environment save at once, and the window says so. The two imports are in *World → Import*.
- **Players (9.2).** The counts open lists of the notes. How to hide something is an expander in the same menu, not a page. *Hide from players* is in the note and in the Explorer's menus.
- **Language rules (9.4).** *Form* or *Text*, for forms and sound changes. The table shows the values of the date on the time bar. Lines it can't show (stems, choices, other dates, part of a row) are counted and quoted below it, and stay as they are. A sound change that does several things at once is shown in the form but can only be edited as text.

All five steps are built. The browser version was checked on copies of Erathis and Avasar. The desktop app itself hasn't been tried since: recent vaults, *Open the sample world* and the pop-out windows are still to be checked there.

**Where to start.** Step 1 is six small changes, and it removes every case found where the app changes or loses something without saying so. After that, the command palette (3.1) and the single time bar (1.1) give the most back.

---

## 11. What became of the first review

Numbers are those in [UX-REVIEW.md](UX-REVIEW.md).

| State | Items |
|---|---|
| **Done** | 3.1 rename, move and menus, 3.4 search context, 4.1 property inputs (as noted there), 6.3 Timeline labels |
| **Partly done** | 1.1 bars per view (since Step 3 the filter is in each panel it affects) · 2.2 map fit (on load only) · 2.3 labels and selection ring (overlaps remain) · 7.2 Graph (*Around* and *Scope* exist, but aren't the default) · 8.1 player safety (GM-only maps are held back; the sign is a small dot) · 10.1 dialog markup |
| **Still open** | 1.2 · 1.3 · 1.4 · 1.5 · 1.6 · 1.7 · 1.8 · 2.1 · 2.4 · 2.5 · 3.2 · 3.3 · 4.2 · 4.3 · 4.4 · 5.1 · 5.2 · 6.1 · 6.2 · 7.1 · 8.2 · 9.1 · 9.2 · 10.2 · 10.3 |

Most open items come back here with new evidence. Still valid but not repeated as items of their own: stacked warning banners (1.3), Delete beside everyday buttons (4.4), hiding the Explorer while writing (9.2) and narrow windows (10.3).
